import type { Session } from "../../src/lib/session";
import {
  clearSessionPerformanceCaches,
  createSessionQueryExecutor,
  deriveSessionCacheKey,
  detectNumericDateOrder,
  getCachedPreviousActiveDate,
  getCachedTableProfile,
  getCachedTableRows,
  getDomainProfile,
  profileDatabaseWithExecutor,
  quoteIdentifier,
  quoteQualifiedTable,
  setCachedPreviousActiveDate,
  setCachedTableProfile,
  setCachedTableRows,
  understandTableForDomain,
  type NumericDateOrder
} from "../profiler";
import type {
  BusinessDomainId,
  ConfidenceLevel,
  DomainTableUnderstanding,
  ReadOnlyQueryExecutor,
  TableProfile
} from "../profiler/types";
import { createRoleAccessor, runDomainCalculator } from "./domain-calculators";
import { getMetricDefinitions } from "./metric-definitions";
import {
  addDaysToDate,
  assertValidTimezone,
  buildPeriodWindow,
  determineTrendDirection,
  evaluateMetricComparisonStatus,
  formatMetricValue,
  resolveComparisonWindow,
  safeChangePercent,
  safeRound,
  toDateKeyInTimezone
} from "./math-and-periods";
import type {
  ComparisonSummary,
  ComparisonWindow,
  DimensionBreakdown,
  DynamicAnalysisOptions,
  DynamicAnalysisResult,
  MetricDefinition,
  MetricResult,
  MetricSourceField,
  PeriodWindow,
  TimeSeriesPoint
} from "./types";

const DEFAULT_TIMEZONE = "Asia/Dhaka";
const MAX_SCOPED_ROWS = 25_000;
const FULL_TABLE_CACHE_ROW_CAP = 3_500;
const SAFE_SCOPED_DETAIL_ROW_CAP = 6_000;

export const PRIMARY_DATE_ROLE_BY_DOMAIN: Record<BusinessDomainId, string> = {
  sales_ecommerce: "transactionDate",
  inventory_supply_chain: "recordedDate",
  marketing_campaigns: "campaignDate",
  finance_expenses: "transactionDate",
  customers_crm: "activityDate",
  operations_fulfillment: "eventDate",
  product_usage_saas: "eventTimestamp"
};

function isDateInComparisonWindow(dateKey: string, comparison: ComparisonWindow): boolean {
  if (comparison.matchingDates) {
    return comparison.matchingDates.includes(dateKey);
  }
  return dateKey >= comparison.start && dateKey <= comparison.end;
}

function checkDefinitionAvailability(
  definition: MetricDefinition,
  understanding: DomainTableUnderstanding,
  allowMediumConfidence: boolean
): {
  available: boolean;
  confidence: ConfidenceLevel | "unavailable";
  missingRoles: string[];
  sourceFields: MetricSourceField[];
  warnings: string[];
  reason: string | null;
} {
  const missingRoles: string[] = [];
  const sourceFields: MetricSourceField[] = [];
  const warnings: string[] = [];
  let minConfidence: ConfidenceLevel = "high";

  const evaluateRole = (role: string): boolean => {
    const assigned = understanding.roleAssignments[role];
    if (!assigned || assigned.confidence === "low") {
      missingRoles.push(role);
      return false;
    }
    if (assigned.ambiguous) {
      missingRoles.push(role);
      warnings.push(`Field "${assigned.columnName}" for role "${role}" is ambiguous and requires confirmation.`);
      return false;
    }
    if (assigned.confidence === "medium" && !allowMediumConfidence) {
      missingRoles.push(role);
      return false;
    }
    if (assigned.confidence === "medium") {
      minConfidence = "medium";
      warnings.push(`Field "${assigned.columnName}" (${role}) was detected with medium confidence; confirm mapping for full accuracy.`);
    }
    sourceFields.push({ role, columnName: assigned.columnName, confidence: assigned.confidence });
    return true;
  };

  let requiredOk = true;
  for (const role of definition.requiredRoles) {
    if (!evaluateRole(role)) requiredOk = false;
  }

  let groupOk = true;
  if (definition.anyOfRoleGroups && definition.anyOfRoleGroups.length > 0) {
    groupOk = false;
    let bestMissing: string[] = definition.anyOfRoleGroups[0];
    let bestFields: MetricSourceField[] = [];
    let bestWarnings: string[] = [];
    let bestConf: ConfidenceLevel = "high";

    for (const group of definition.anyOfRoleGroups) {
      const gMissing: string[] = [];
      const gFields: MetricSourceField[] = [];
      const gWarnings: string[] = [];
      let gConf: ConfidenceLevel = "high";

      for (const role of group) {
        const assigned = understanding.roleAssignments[role];
        if (!assigned || assigned.confidence === "low" || assigned.ambiguous || (assigned.confidence === "medium" && !allowMediumConfidence)) {
          gMissing.push(role);
        } else {
          if (assigned.confidence === "medium") {
            gConf = "medium";
            gWarnings.push(`Field "${assigned.columnName}" (${role}) was detected with medium confidence.`);
          }
          gFields.push({ role, columnName: assigned.columnName, confidence: assigned.confidence });
        }
      }

      if (gMissing.length === 0) {
        groupOk = true;
        bestFields = gFields;
        bestWarnings = gWarnings;
        bestConf = gConf;
        if (gConf === "high") break;
      } else if (gMissing.length < bestMissing.length) {
        bestMissing = gMissing;
      }
    }

    if (groupOk) {
      sourceFields.push(...bestFields);
      warnings.push(...bestWarnings);
      if (bestConf === "medium") minConfidence = "medium";
    } else {
      missingRoles.push(...bestMissing);
    }
  }

  // Record any optional source fields that are present
  for (const optRole of definition.optionalRoles || []) {
    const assigned = understanding.roleAssignments[optRole];
    if (assigned && (assigned.confidence === "high" || (allowMediumConfidence && assigned.confidence === "medium" && !assigned.ambiguous))) {
      sourceFields.push({ role: optRole, columnName: assigned.columnName, confidence: assigned.confidence });
    }
  }

  const dedupMissing = [...new Set(missingRoles)];
  const dedupSourceFields = [...new Map(sourceFields.map(f => [f.role, f])).values()];
  const available = requiredOk && groupOk;

  return {
    available,
    confidence: available ? minConfidence : "unavailable",
    missingRoles: dedupMissing,
    sourceFields: dedupSourceFields,
    warnings: [...new Set(warnings)],
    reason: available ? null : `Missing or unconfirmed required semantic field(s): ${dedupMissing.join(", ")}.`
  };
}

function buildComparisonSummary(metrics: MetricResult[], comparison: ComparisonWindow | null, comparisonRowCount: number): ComparisonSummary {
  if (!comparison) {
    return { available: false, reason: "No comparison period selected.", improvedCount: 0, declinedCount: 0, flatCount: 0 };
  }
  if (comparisonRowCount === 0) {
    return { available: false, reason: `No historical records found in comparison period (${comparison.label}).`, improvedCount: 0, declinedCount: 0, flatCount: 0 };
  }

  let improvedCount = 0;
  let declinedCount = 0;
  let flatCount = 0;
  let comparedAny = false;

  for (const metric of metrics) {
    if (metric.availability !== "available" || metric.changePercent === null) continue;
    comparedAny = true;
    if (metric.trendDirection === "flat") {
      flatCount += 1;
    } else if (metric.polarity === "higher_is_better") {
      if (metric.trendDirection === "up") improvedCount += 1;
      else if (metric.trendDirection === "down") declinedCount += 1;
    } else if (metric.polarity === "lower_is_better") {
      if (metric.trendDirection === "down") improvedCount += 1;
      else if (metric.trendDirection === "up") declinedCount += 1;
    }
  }

  return {
    available: comparedAny,
    reason: comparedAny ? null : "Historical records exist, but no metrics had a valid non-zero comparison baseline.",
    improvedCount,
    declinedCount,
    flatCount
  };
}

function humanizeColumnName(columnName: string): string {
  return columnName
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, ch => ch.toUpperCase());
}

function isNonMeasureIdentifierColumn(columnName: string, isPrimaryKey: boolean): boolean {
  if (isPrimaryKey) return true;
  const norm = columnName.toLowerCase();
  if (/^(?:id|row_?id|record_?id|seq|index)$/.test(norm)) return true;
  if (/(?:_id|id$|uuid|guid|zip|postal|phone|mobile|ssn|latitude|longitude|lat$|lng$|lon$|year$)/.test(norm)) return true;
  return false;
}

function shouldAverageDirectColumn(columnName: string): boolean {
  const norm = columnName.toLowerCase();
  return /(rate|ratio|percent|pct|margin|avg|average|mean|score|rating|price|cost|temp|temperature|age|duration|latency|bmi|gpa|discount)/.test(norm);
}

function parseFiniteNum(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const cleaned = value.replace(/[$,%\s,]/g, "");
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function aggregateColumnValues(rows: Array<Record<string, unknown>>, colName: string, useAvg: boolean): number | null {
  let sum = 0;
  let count = 0;
  for (const row of rows) {
    const num = parseFiniteNum(row[colName]);
    if (num !== null) {
      sum += num;
      count += 1;
    }
  }
  if (count === 0) return null;
  return safeRound(useAvg ? sum / count : sum, 2);
}

function buildDirectColumnExtras(input: {
  tableProfile: TableProfile;
  existingMetrics: MetricResult[];
  periodRows: Array<Record<string, unknown>>;
  comparisonRows: Array<Record<string, unknown>>;
  period: PeriodWindow;
  comparison: ComparisonWindow | null;
  dateColumn: string | null;
  timezone: string;
  existingBreakdowns: DimensionBreakdown[];
  existingTimeSeries: TimeSeriesPoint[];
}): {
  extraMetrics: MetricResult[];
  breakdowns: DimensionBreakdown[];
  timeSeries: TimeSeriesPoint[];
} {
  const coveredColumns = new Set<string>();
  for (const m of input.existingMetrics) {
    if (m.availability === "available") {
      for (const sf of m.sourceFields) {
        coveredColumns.add(sf.columnName.toLowerCase());
      }
    }
  }

  const numericCols = input.tableProfile.columns.filter(
    col => col.category === "numeric" && !col.isSensitive && col.supported && !isNonMeasureIdentifierColumn(col.name, col.isPrimaryKey)
  );

  const extraMetrics: MetricResult[] = [];
  const primaryNumericCols: Array<{ name: string; metricId: string; useAvg: boolean }> = [];

  for (const col of numericCols.slice(0, 14)) {
    const metricId = `col_${col.name.replace(/[^a-zA-Z0-9]+/g, "_")}`;
    const useAvg = shouldAverageDirectColumn(col.name);
    primaryNumericCols.push({ name: col.name, metricId, useAvg });
    if (coveredColumns.has(col.name.toLowerCase())) continue;

    const value = aggregateColumnValues(input.periodRows, col.name, useAvg);
    if (value === null) continue;
    const rawCompVal = input.comparison && input.comparisonRows.length > 0
      ? aggregateColumnValues(input.comparisonRows, col.name, useAvg)
      : null;
    const comparisonValue = rawCompVal !== null && input.comparison && !useAvg && input.period.dayCount !== input.comparison.dayCount
      ? safeRound((rawCompVal / input.comparison.dayCount) * input.period.dayCount, 2)
      : rawCompVal;
    const label = humanizeColumnName(col.name);
    const displayName = useAvg ? `Avg ${label}` : label;
    const evalStatus = evaluateMetricComparisonStatus({
      metricId,
      metricName: displayName,
      polarity: "higher_is_better",
      currentValue: value,
      referenceValue: comparisonValue,
      available: true
    });

    extraMetrics.push({
      metricId,
      name: displayName,
      description: `${useAvg ? "Average" : "Total"} of column "${col.name}" across active dataset records.`,
      value,
      formattedValue: formatMetricValue(value, "quantity", "units"),
      format: "quantity",
      unit: "units",
      polarity: "higher_is_better",
      reportingPeriod: input.period,
      comparisonValue,
      formattedComparisonValue: formatMetricValue(comparisonValue, "quantity", "units"),
      comparisonPeriod: input.comparison,
      absoluteChange: evalStatus.absoluteChange,
      changePercent: evalStatus.changePercent,
      trendDirection: evalStatus.trendDirection,
      performanceDirection: evalStatus.performanceDirection,
      performanceLabel: evalStatus.performanceLabel,
      financialPosition: evalStatus.financialPosition,
      financialPositionLabel: evalStatus.financialPositionLabel,
      isLossPosition: evalStatus.isLossPosition,
      availability: "available",
      confidence: "high",
      missingRequiredFields: [],
      unavailableReason: null,
      sourceFields: [{ role: col.name, columnName: col.name, confidence: "high" }],
      warnings: []
    });
  }

  // Always include Total Records if no available metric already represents row/order count
  const hasCountMetric = input.existingMetrics.some(
    m => m.availability === "available" && m.format === "count"
  );
  if (!hasCountMetric && input.periodRows.length > 0) {
    const currCount = input.periodRows.length;
    const rawCompCount = input.comparison && input.comparisonRows.length > 0 ? input.comparisonRows.length : null;
    const compCount = rawCompCount !== null && input.comparison && input.period.dayCount !== input.comparison.dayCount
      ? safeRound((rawCompCount / input.comparison.dayCount) * input.period.dayCount, 2)
      : rawCompCount;
    const countEval = evaluateMetricComparisonStatus({
      metricId: "col_record_count",
      metricName: "Total Records",
      polarity: "higher_is_better",
      currentValue: currCount,
      referenceValue: compCount,
      available: true
    });
    extraMetrics.unshift({
      metricId: "col_record_count",
      name: "Total Records",
      description: `Total records in "${input.tableProfile.name}" for the active reporting window.`,
      value: currCount,
      formattedValue: formatMetricValue(currCount, "count", "count"),
      format: "count",
      unit: "count",
      polarity: "higher_is_better",
      reportingPeriod: input.period,
      comparisonValue: compCount,
      formattedComparisonValue: formatMetricValue(compCount, "count", "count"),
      comparisonPeriod: input.comparison,
      absoluteChange: countEval.absoluteChange,
      changePercent: countEval.changePercent,
      trendDirection: countEval.trendDirection,
      performanceDirection: countEval.performanceDirection,
      performanceLabel: countEval.performanceLabel,
      financialPosition: countEval.financialPosition,
      financialPositionLabel: countEval.financialPositionLabel,
      isLossPosition: countEval.isLossPosition,
      availability: "available",
      confidence: "high",
      missingRequiredFields: [],
      unavailableReason: null,
      sourceFields: [],
      warnings: []
    });
  }

  // Build direct categorical breakdowns if none were produced by domain calculator
  let breakdowns = input.existingBreakdowns;
  if (breakdowns.length === 0 && input.periodRows.length > 0) {
    const primaryMeasure = primaryNumericCols[0] || null;
    const catCols = input.tableProfile.columns.filter(
      col =>
        col.category === "categorical"
        && !col.isSensitive
        && !col.isPrimaryKey
        && col.supported
        && col.distinctCount !== null
        && col.distinctCount >= 2
        && col.distinctCount <= 60
    ).slice(0, 3);

    breakdowns = catCols.map(catCol => {
      const grouped = new Map<string, { value: number; count: number }>();
      for (const row of input.periodRows) {
        const raw = row[catCol.name];
        const label = raw === null || raw === undefined || String(raw).trim() === "" ? "Unspecified" : String(raw).trim();
        const entry = grouped.get(label) || { value: 0, count: 0 };
        entry.count += 1;
        if (primaryMeasure) {
          const num = parseFiniteNum(row[primaryMeasure.name]);
          if (num !== null) entry.value += num;
        } else {
          entry.value += 1;
        }
        grouped.set(label, entry);
      }

      const itemsRaw = [...grouped.entries()].map(([label, entry]) => {
        const primaryValue = primaryMeasure?.useAvg && entry.count > 0
          ? safeRound(entry.value / entry.count, 2)
          : safeRound(entry.value, 2);
        return {
          label,
          primaryValue,
          primaryMetricId: primaryMeasure ? primaryMeasure.metricId : "col_record_count",
          recordCount: entry.count,
          metrics: { [primaryMeasure ? primaryMeasure.metricId : "col_record_count"]: primaryValue },
          sharePercent: null as number | null
        };
      }).sort((a, b) => b.primaryValue - a.primaryValue);

      const totalVal = itemsRaw.reduce((acc, item) => acc + Math.max(0, item.primaryValue), 0);
      const items = itemsRaw.slice(0, 10).map(item => ({
        ...item,
        sharePercent: totalVal > 0 ? safeRound((Math.max(0, item.primaryValue) / totalVal) * 100, 1) : null
      }));

      return {
        dimensionId: `col_${catCol.name.replace(/[^a-zA-Z0-9]+/g, "_")}`,
        label: humanizeColumnName(catCol.name),
        sourceColumn: catCol.name,
        primaryMetricId: primaryMeasure ? primaryMeasure.metricId : "col_record_count",
        items,
        totalItems: itemsRaw.length
      };
    });
  }

  // Build direct daily time series if none were produced by domain calculator
  let timeSeries = input.existingTimeSeries;
  if (timeSeries.length === 0 && input.dateColumn && input.periodRows.length > 0) {
    const byDate = new Map<string, Array<Record<string, unknown>>>();
    for (const row of input.periodRows) {
      const dateKey = toDateKeyInTimezone(row[input.dateColumn], input.timezone);
      if (!dateKey) continue;
      const list = byDate.get(dateKey) || [];
      list.push(row);
      byDate.set(dateKey, list);
    }
    const trackedCols = primaryNumericCols.slice(0, 4);
    timeSeries = [...byDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, dayRows]) => {
        const metricsMap: Record<string, number | null> = { col_record_count: dayRows.length };
        for (const tc of trackedCols) {
          metricsMap[tc.metricId] = aggregateColumnValues(dayRows, tc.name, tc.useAvg);
        }
        return { date, recordCount: dayRows.length, metrics: metricsMap };
      });
  }

  return { extraMetrics, breakdowns, timeSeries };
}

function resolveDateColumnOrder(
  tableProfile: TableProfile,
  dateColumn: string | null | undefined,
  rows: Array<Record<string, unknown>>
): NumericDateOrder | undefined {
  if (!dateColumn) return undefined;
  const colMeta = tableProfile.columns.find(c => c.name === dateColumn);
  const fmt = colMeta?.temporalStats?.detectedFormat;
  if (fmt === "dmy" || fmt === "mdy") return fmt;
  if (rows.length > 0) {
    return detectNumericDateOrder(rows.map(r => r[dateColumn])) ?? undefined;
  }
  return undefined;
}

function assembleAnalysisResult(
  tableProfile: TableProfile,
  understanding: DomainTableUnderstanding,
  rows: Array<Record<string, unknown>>,
  options: DynamicAnalysisOptions,
  executionMode: "database_aggregate" | "scoped_records" | "in_memory",
  extraWarnings: string[] = []
): DynamicAnalysisResult {
  const timezone = assertValidTimezone(options.timezone || DEFAULT_TIMEZONE);
  const period = buildPeriodWindow(options.periodStart, options.periodEnd, timezone);
  const comparison = resolveComparisonWindow(
    period,
    options.comparisonPreset ?? "previous_30_days",
    options.comparisonStart,
    options.comparisonEnd
  );
  const allowMedium = options.allowMediumConfidence ?? true;
  const domainProfile = getDomainProfile(understanding.domainId);
  const primaryDateRole = PRIMARY_DATE_ROLE_BY_DOMAIN[understanding.domainId];
  const fallbackTemporalCol = tableProfile.columns.find(c => c.category === "temporal" && !c.isSensitive)?.name || null;
  const mappedDateCol = understanding.roleAssignments[primaryDateRole]?.columnName || null;
  const activeDateColumn = mappedDateCol || (options.includeAllDatasetColumns ? fallbackTemporalCol : null);
  const dateOrder = resolveDateColumnOrder(tableProfile, activeDateColumn, rows);
  const accessor = createRoleAccessor(understanding, timezone, allowMedium, dateOrder);

  const dataQualityWarnings: string[] = [...extraWarnings, ...tableProfile.warnings];
  if (tableProfile.isEmpty || rows.length === 0) {
    dataQualityWarnings.push("Dataset contains no records for the inspected window.");
  }
  if (!options.includeAllDatasetColumns && understanding.ambiguousColumns.length > 0) {
    dataQualityWarnings.push(`Ambiguous column(s) requiring confirmation: ${understanding.ambiguousColumns.join(", ")}.`);
  }

  let invalidDateRows = 0;
  const periodRows: Array<Record<string, unknown>> = [];
  const comparisonRows: Array<Record<string, unknown>> = [];

  if (activeDateColumn) {
    for (const row of rows) {
      const rawDate = row[activeDateColumn];
      const dateKey = toDateKeyInTimezone(rawDate, timezone, dateOrder);
      if (!dateKey) {
        if (rawDate !== null && rawDate !== undefined && String(rawDate).trim() !== "") {
          invalidDateRows += 1;
        }
        continue;
      }
      if (dateKey >= period.start && dateKey <= period.end) {
        periodRows.push(row);
      }
      if (comparison && isDateInComparisonWindow(dateKey, comparison)) {
        comparisonRows.push(row);
      }
    }
    if (options.includeAllDatasetColumns && periodRows.length === 0 && comparisonRows.length === 0 && invalidDateRows === rows.length && rows.length > 0) {
      // Every row in the inferred date column was non-date text -> analyze all rows directly instead of returning 0s
      periodRows.push(...rows);
    }
  } else if (options.includeAllDatasetColumns) {
    // Table has no date column: evaluate all rows directly across the dataset's actual columns
    periodRows.push(...rows);
  } else {
    dataQualityWarnings.push(`Primary date role "${primaryDateRole}" is unavailable for ${domainProfile.name}; period filtering cannot be applied.`);
  }

  if (invalidDateRows > 0) {
    dataQualityWarnings.push(`Skipped ${invalidDateRows} record(s) with unparseable or invalid dates.`);
  }

  const calcOutput = accessor.has(primaryDateRole)
    ? runDomainCalculator(understanding.domainId, {
        understanding,
        allRows: rows,
        periodRows,
        comparisonRows,
        period,
        comparison,
        options,
        accessor
      })
    : {
        values: {},
        comparisonValues: {},
        metricWarnings: {},
        unavailableOverrides: {},
        timeSeries: [],
        breakdowns: [],
        domainWarnings: []
      };

  dataQualityWarnings.push(...calcOutput.domainWarnings);

  const definitions = getMetricDefinitions(understanding.domainId);
  const metrics: MetricResult[] = definitions.map(definition => {
    const check = checkDefinitionAvailability(definition, understanding, allowMedium);
    const warnings = [...check.warnings, ...(calcOutput.metricWarnings[definition.id] || [])];
    const override = calcOutput.unavailableOverrides[definition.id];

    if (!check.available) {
      return {
        metricId: definition.id,
        name: definition.name,
        description: definition.description,
        value: null,
        formattedValue: null,
        format: definition.format,
        unit: definition.unit,
        polarity: definition.polarity,
        reportingPeriod: period,
        comparisonValue: null,
        formattedComparisonValue: null,
        comparisonPeriod: comparison,
        changePercent: null,
        trendDirection: "unavailable",
        availability: "unavailable",
        confidence: "unavailable",
        missingRequiredFields: check.missingRoles,
        unavailableReason: check.reason,
        sourceFields: check.sourceFields,
        warnings
      };
    }

    if (override) {
      return {
        metricId: definition.id,
        name: definition.name,
        description: definition.description,
        value: null,
        formattedValue: null,
        format: definition.format,
        unit: definition.unit,
        polarity: definition.polarity,
        reportingPeriod: period,
        comparisonValue: null,
        formattedComparisonValue: null,
        comparisonPeriod: comparison,
        changePercent: null,
        trendDirection: "unavailable",
        availability: override.status,
        confidence: "unavailable",
        missingRequiredFields: override.missingRoles || [],
        unavailableReason: override.reason,
        sourceFields: check.sourceFields,
        warnings
      };
    }

    const rawValue = calcOutput.values[definition.id];
    const value = rawValue !== undefined && rawValue !== null && Number.isFinite(rawValue) ? rawValue : null;

    if (value === null) {
      return {
        metricId: definition.id,
        name: definition.name,
        description: definition.description,
        value: null,
        formattedValue: null,
        format: definition.format,
        unit: definition.unit,
        polarity: definition.polarity,
        reportingPeriod: period,
        comparisonValue: null,
        formattedComparisonValue: null,
        comparisonPeriod: comparison,
        changePercent: null,
        trendDirection: "unavailable",
        availability: "insufficient_data",
        confidence: "unavailable",
        missingRequiredFields: [],
        unavailableReason: "Insufficient non-null or non-zero records to compute this metric without division by zero.",
        sourceFields: check.sourceFields,
        warnings
      };
    }

    const rawComp = comparison && comparisonRows.length > 0 ? calcOutput.comparisonValues[definition.id] : null;
    let comparisonValue = rawComp !== undefined && rawComp !== null && Number.isFinite(rawComp) ? rawComp : null;

    if (comparison && comparisonValue !== null && definition.normalizeComparisonByDay && period.dayCount !== comparison.dayCount) {
      // Scale comparison volume to match reportingPeriod.dayCount FIRST, then derive
      // absoluteChange & changePercent strictly from the exact displayed (value, comparisonValue) pair.
      comparisonValue = safeRound((comparisonValue / comparison.dayCount) * period.dayCount, 2);
    }

    const evalStatus = evaluateMetricComparisonStatus({
      metricId: definition.id,
      metricName: definition.name,
      polarity: definition.polarity,
      currentValue: value,
      referenceValue: comparison ? comparisonValue : null,
      available: true
    });

    if (comparison && comparisonValue === 0 && evalStatus.changePercent === null) {
      warnings.push("Comparison baseline is zero; percentage change omitted to avoid invalid or infinite growth rates.");
    }

    return {
      metricId: definition.id,
      name: definition.name,
      description: definition.description,
      value,
      formattedValue: formatMetricValue(value, definition.format, definition.unit),
      format: definition.format,
      unit: definition.unit,
      polarity: definition.polarity,
      reportingPeriod: period,
      comparisonValue,
      formattedComparisonValue: formatMetricValue(comparisonValue, definition.format, definition.unit),
      comparisonPeriod: comparison,
      absoluteChange: evalStatus.absoluteChange,
      changePercent: evalStatus.changePercent,
      trendDirection: evalStatus.trendDirection,
      performanceDirection: evalStatus.performanceDirection,
      performanceLabel: evalStatus.performanceLabel,
      financialPosition: evalStatus.financialPosition,
      financialPositionLabel: evalStatus.financialPositionLabel,
      isLossPosition: evalStatus.isLossPosition,
      availability: "available",
      confidence: check.confidence,
      missingRequiredFields: [],
      unavailableReason: null,
      sourceFields: check.sourceFields,
      warnings: [...new Set(warnings)]
    };
  });

  let finalMetrics = metrics;
  let finalBreakdowns = calcOutput.breakdowns;
  let finalTimeSeries = calcOutput.timeSeries;

  if (options.includeAllDatasetColumns) {
    const directExtras = buildDirectColumnExtras({
      tableProfile,
      existingMetrics: metrics,
      periodRows,
      comparisonRows,
      period,
      comparison,
      dateColumn: activeDateColumn,
      timezone,
      existingBreakdowns: calcOutput.breakdowns,
      existingTimeSeries: calcOutput.timeSeries
    });
    finalMetrics = [...metrics.filter(m => m.availability === "available"), ...directExtras.extraMetrics];
    finalBreakdowns = directExtras.breakdowns;
    finalTimeSeries = directExtras.timeSeries;
  }

  const availableMetrics = finalMetrics.filter(m => m.availability === "available");
  const unavailableMetrics = finalMetrics.filter(m => m.availability !== "available");

  return {
    domainId: understanding.domainId,
    domainName: domainProfile.name,
    tableName: tableProfile.name,
    generatedAt: (options.now || new Date()).toISOString(),
    timezone,
    reportingPeriod: period,
    comparisonPeriod: comparison,
    metrics: finalMetrics,
    availableMetrics,
    unavailableMetrics,
    timeSeries: finalTimeSeries,
    breakdowns: finalBreakdowns,
    comparisonSummary: buildComparisonSummary(finalMetrics, comparison, comparisonRows.length),
    dataQualityWarnings: [...new Set(dataQualityWarnings)],
    source: {
      tableName: tableProfile.name,
      rowCountInPeriod: periodRows.length,
      rowCountInComparison: comparisonRows.length,
      totalRowsEvaluated: rows.length,
      executionMode,
      roleAssignments: understanding.roleAssignments,
      missingRequiredRoles: understanding.missingRequiredRoles,
      domainFitScore: understanding.domainFitScore
    },
    domainSpecificData: calcOutput.domainSpecificData
  };
}

function diffDaysInclusive(startIso: string, endIso: string): number {
  const s = Date.parse(`${startIso}T00:00:00Z`);
  const e = Date.parse(`${endIso}T00:00:00Z`);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return 1;
  return Math.floor((e - s) / 86_400_000) + 1;
}

function buildDatasetAnchoredOptions(input: {
  options: DynamicAnalysisOptions;
  earliestDate: string | null;
  latestDate: string | null;
  previousActiveDate?: string | null;
}): DynamicAnalysisOptions {
  const { options, earliestDate, latestDate, previousActiveDate } = input;
  if (!options.anchorToDatasetDates || !latestDate) return options;

  const preset = options.comparisonPreset ?? "previous_day";
  const earliest = earliestDate && earliestDate <= latestDate ? earliestDate : latestDate;
  const totalSpanDays = diffDaysInclusive(earliest, latestDate);

  if (preset === "none") {
    return {
      ...options,
      periodStart: earliest,
      periodEnd: latestDate,
      comparisonPreset: "none"
    };
  }

  if (preset === "previous_7_days" || preset === "previous_week") {
    const windowDays = totalSpanDays >= 14 ? 7 : Math.max(1, Math.floor(totalSpanDays / 2));
    const periodStart = addDaysToDate(latestDate, -(windowDays - 1));
    const compEnd = addDaysToDate(periodStart, -1);
    const compStart = addDaysToDate(compEnd, -(windowDays - 1));
    if (compEnd >= earliest) {
      return {
        ...options,
        periodStart,
        periodEnd: latestDate,
        comparisonPreset: "custom",
        comparisonStart: compStart < earliest ? earliest : compStart,
        comparisonEnd: compEnd
      };
    }
    return { ...options, periodStart: earliest, periodEnd: latestDate, comparisonPreset: "none" };
  }

  if (preset === "previous_30_days" || preset === "previous_month") {
    const windowDays = totalSpanDays >= 60 ? 30 : Math.max(1, Math.floor(totalSpanDays / 2));
    const periodStart = addDaysToDate(latestDate, -(windowDays - 1));
    const compEnd = addDaysToDate(periodStart, -1);
    const compStart = addDaysToDate(compEnd, -(windowDays - 1));
    if (compEnd >= earliest) {
      return {
        ...options,
        periodStart,
        periodEnd: latestDate,
        comparisonPreset: "custom",
        comparisonStart: compStart < earliest ? earliest : compStart,
        comparisonEnd: compEnd
      };
    }
    return { ...options, periodStart: earliest, periodEnd: latestDate, comparisonPreset: "none" };
  }

  if (preset === "previous_90_days" || preset === "previous_180_days" || preset === "previous_365_days") {
    const targetDays = preset === "previous_90_days" ? 90 : preset === "previous_180_days" ? 180 : 365;
    const windowDays = totalSpanDays >= targetDays * 2
      ? targetDays
      : Math.max(1, Math.floor(totalSpanDays / 2));
    const periodStart = addDaysToDate(latestDate, -(windowDays - 1));
    const compEnd = addDaysToDate(periodStart, -1);
    const compStart = addDaysToDate(compEnd, -(windowDays - 1));
    if (compEnd >= earliest) {
      return {
        ...options,
        periodStart,
        periodEnd: latestDate,
        comparisonPreset: "custom",
        comparisonStart: compStart < earliest ? earliest : compStart,
        comparisonEnd: compEnd
      };
    }
    return { ...options, periodStart: earliest, periodEnd: latestDate, comparisonPreset: "none" };
  }

  if (preset === "same_weekday_previous_weeks") {
    return {
      ...options,
      periodStart: latestDate,
      periodEnd: latestDate,
      comparisonPreset: "same_weekday_previous_weeks"
    };
  }

  // Default ("previous_day"): anchor to latest available date in dataset and compare against
  // previous calendar day if populated, otherwise the actual previous active date in the dataset!
  const prevCalendarDay = addDaysToDate(latestDate, -1);
  if (previousActiveDate && previousActiveDate < latestDate && previousActiveDate !== prevCalendarDay) {
    return {
      ...options,
      periodStart: latestDate,
      periodEnd: latestDate,
      comparisonPreset: "custom",
      comparisonStart: previousActiveDate,
      comparisonEnd: previousActiveDate
    };
  }

  return {
    ...options,
    periodStart: latestDate,
    periodEnd: latestDate,
    comparisonPreset: preset
  };
}

/**
 * Pure reusable entry point for running the Dynamic Metrics Engine on an in-memory row set
 * with an existing Stage 1 TableProfile (supports unit tests, local SQLite, and previews).
 */
export function runDynamicAnalysisFromRows(
  tableProfile: TableProfile,
  rows: Array<Record<string, unknown>>,
  options: DynamicAnalysisOptions
): DynamicAnalysisResult {
  const domainId = options.domainId || "sales_ecommerce";
  const understanding = understandTableForDomain(tableProfile, domainId, {
    isSelectedDomain: Boolean(options.domainId),
    overrides: options.overrides
  });

  let effectiveOptions = options;
  if (options.anchorToDatasetDates) {
    const timezone = assertValidTimezone(options.timezone || DEFAULT_TIMEZONE);
    const primaryDateRole = PRIMARY_DATE_ROLE_BY_DOMAIN[domainId];
    const fallbackTemporalCol = tableProfile.columns.find(c => c.category === "temporal" && !c.isSensitive)?.name;
    const dateColumn = understanding.roleAssignments[primaryDateRole]?.columnName || fallbackTemporalCol;
    const distinctDates = new Set<string>();
    if (dateColumn) {
      const colOrder = resolveDateColumnOrder(tableProfile, dateColumn, rows);
      for (const row of rows) {
        const key = toDateKeyInTimezone(row[dateColumn], timezone, colOrder);
        if (key) distinctDates.add(key);
      }
    }
    const sortedDates = [...distinctDates].sort();
    const earliestDate = sortedDates[0] || tableProfile.freshness.earliestDate?.slice(0, 10) || null;
    const latestDate = sortedDates[sortedDates.length - 1] || tableProfile.freshness.latestDate?.slice(0, 10) || null;
    const previousActiveDate = sortedDates.length >= 2 ? sortedDates[sortedDates.length - 2] : null;
    effectiveOptions = buildDatasetAnchoredOptions({
      options,
      earliestDate,
      latestDate,
      previousActiveDate
    });
  }

  return assembleAnalysisResult(tableProfile, understanding, rows, effectiveOptions, "in_memory");
}

function getSafeDatasetColumns(tableProfile: TableProfile): string[] {
  return tableProfile.columns
    .filter(c => !c.isSensitive && c.supported)
    .map(c => c.name);
}

function getSafeMappedColumns(tableProfile: TableProfile, understanding: DomainTableUnderstanding): string[] {
  const sensitiveSet = new Set(tableProfile.columns.filter(c => c.isSensitive).map(c => c.name));
  const supportedSet = new Set(tableProfile.columns.filter(c => c.supported).map(c => c.name));
  const cols = new Set<string>();

  for (const assignment of Object.values(understanding.roleAssignments)) {
    if (assignment.confidence === "low") continue;
    if (sensitiveSet.has(assignment.columnName)) continue;
    if (!supportedSet.has(assignment.columnName)) continue;
    cols.add(assignment.columnName);
  }
  return [...cols];
}

function computeHistoryStart(
  domainId: BusinessDomainId,
  period: PeriodWindow,
  comparison: ComparisonWindow | null
): string {
  const candidates: string[] = [period.start];
  if (comparison) candidates.push(comparison.start);
  if (domainId === "product_usage_saas") {
    candidates.push(addDaysToDate(period.end, -29)); // Ensure 30-day window for MAU
  }
  if (domainId === "customers_crm" || domainId === "inventory_supply_chain" || domainId === "sales_ecommerce") {
    candidates.push(addDaysToDate(period.end, -90));
  }
  return candidates.sort()[0];
}

function isTextStoredDateColumn(tableProfile: TableProfile, dateColumn: string): boolean {
  const meta = tableProfile.columns.find(c => c.name === dateColumn);
  if (!meta) return false;
  const dt = meta.rawDataType.toLowerCase();
  return Boolean(meta.temporalStats?.inferredFromText || dt.includes("text") || dt.includes("char"));
}

export function buildSafeDateRangePredicate(
  tableProfile: TableProfile,
  dateColumn: string,
  qDate: string,
  windowStart: string,
  windowEnd: string
): { predicate: string; dateGroupExpr: string } {
  if (isTextStoredDateColumn(tableProfile, dateColumn)) {
    const colMeta = tableProfile.columns.find(c => c.name === dateColumn);
    const fmt = colMeta?.temporalStats?.detectedFormat;
    const expr = `TRIM(CAST(${qDate} AS TEXT))`;
    if (fmt === "dmy" || fmt === "mdy") {
      const slashNorm = `REPLACE(SPLIT_PART(${expr}, ' ', 1), '-', '/')`;
      const validGuard = `${expr} ~ '^[0-9]{1,2}[/-][0-9]{1,2}[/-][0-9]{4}'`;
      const normDateText = fmt === "dmy"
        ? `CONCAT(SPLIT_PART(${slashNorm}, '/', 3), '-', LPAD(SPLIT_PART(${slashNorm}, '/', 2), 2, '0'), '-', LPAD(SPLIT_PART(${slashNorm}, '/', 1), 2, '0'))`
        : `CONCAT(SPLIT_PART(${slashNorm}, '/', 3), '-', LPAD(SPLIT_PART(${slashNorm}, '/', 1), 2, '0'), '-', LPAD(SPLIT_PART(${slashNorm}, '/', 2), 2, '0'))`;
      return {
        predicate: `${validGuard} AND ${normDateText} >= '${windowStart}' AND ${normDateText} <= '${windowEnd}'`,
        dateGroupExpr: normDateText
      };
    }
    const normDateText = `REPLACE(SUBSTRING(${expr} FROM 1 FOR 10), '/', '-')`;
    const validGuard = `${expr} ~ '^[0-9]{4}[-/][0-9]{1,2}[-/][0-9]{1,2}'`;
    return {
      predicate: `${validGuard} AND ${normDateText} >= '${windowStart}' AND ${normDateText} <= '${windowEnd}'`,
      dateGroupExpr: normDateText
    };
  }
  return {
    predicate: `${qDate} >= '${windowStart}' AND ${qDate} <= '${windowEnd} 23:59:59'`,
    dateGroupExpr: `CAST(${qDate} AS DATE)`
  };
}

export function buildWindowCountSql(
  tableProfile: TableProfile,
  dateColumn: string,
  windowStart: string,
  windowEnd: string
): string {
  const allowedTables = new Set([tableProfile.name]);
  const allowedCols = new Set(tableProfile.columns.map(c => c.name));
  const qualified = quoteQualifiedTable(tableProfile.schema, tableProfile.name, allowedTables);
  const qDate = quoteIdentifier(dateColumn, allowedCols);
  const { predicate } = buildSafeDateRangePredicate(tableProfile, dateColumn, qDate, windowStart, windowEnd);
  return `SELECT COUNT(*) AS row_count FROM ${qualified} WHERE ${predicate}`;
}

export function buildScopedColumnsQuerySql(
  tableProfile: TableProfile,
  columns: string[],
  dateColumn: string,
  windowStart: string,
  windowEnd: string,
  limit = MAX_SCOPED_ROWS
): string {
  const allowedTables = new Set([tableProfile.name]);
  const allowedCols = new Set(tableProfile.columns.filter(c => !c.isSensitive && c.supported).map(c => c.name));
  const qualified = quoteQualifiedTable(tableProfile.schema, tableProfile.name, allowedTables);
  const quotedCols = columns.map(col => quoteIdentifier(col, allowedCols));
  const qDate = quoteIdentifier(dateColumn, allowedCols);
  const safeLimit = Math.max(1, Math.min(Math.trunc(limit), MAX_SCOPED_ROWS));
  const { predicate } = buildSafeDateRangePredicate(tableProfile, dateColumn, qDate, windowStart, windowEnd);
  return `SELECT ${quotedCols.join(", ")} FROM ${qualified} WHERE ${predicate} ORDER BY ${qDate} ASC LIMIT ${safeLimit}`;
}

export function buildDatabaseAggregateFallbackSql(
  tableProfile: TableProfile,
  understanding: DomainTableUnderstanding,
  dateColumn: string,
  windowStart: string,
  windowEnd: string
): string {
  const allowedTables = new Set([tableProfile.name]);
  const allowedCols = new Set(tableProfile.columns.filter(c => !c.isSensitive && c.supported).map(c => c.name));
  const colMetaByName = new Map(tableProfile.columns.map(c => [c.name, c]));
  const qualified = quoteQualifiedTable(tableProfile.schema, tableProfile.name, allowedTables);
  const qDate = quoteIdentifier(dateColumn, allowedCols);
  const { predicate, dateGroupExpr } = buildSafeDateRangePredicate(tableProfile, dateColumn, qDate, windowStart, windowEnd);

  const selectParts: string[] = [`${dateGroupExpr} AS ${qDate}`, `COUNT(*) AS _agg_row_count`];

  // Include distinct count of the domain's primary entity identifier when mapped
  const entityRoleCandidates = ["orderId", "skuId", "campaignId", "transactionId", "customerId", "shipmentId", "userId"];
  for (const role of entityRoleCandidates) {
    const colName = understanding.roleAssignments[role]?.columnName;
    if (colName && allowedCols.has(colName)) {
      const qEntity = quoteIdentifier(colName, allowedCols);
      selectParts.push(`COUNT(DISTINCT ${qEntity}) AS _agg_distinct_entities`);
      break;
    }
  }

  const addedNumericCols = new Set<string>();
  const addNumericSum = (colName: string) => {
    if (colName === dateColumn || addedNumericCols.has(colName) || !allowedCols.has(colName)) return;
    const meta = colMetaByName.get(colName);
    if (!meta || meta.category !== "numeric") return;
    const qCol = quoteIdentifier(colName, allowedCols);
    const dt = meta.rawDataType.toLowerCase();
    const isNativeNumeric = /int|numeric|decimal|real|double|float|money/.test(dt);
    const sumExpr = isNativeNumeric
      ? `COALESCE(SUM(${qCol}::double precision), 0)`
      : `COALESCE(SUM(CASE WHEN TRIM(CAST(${qCol} AS TEXT)) ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN CAST(TRIM(CAST(${qCol} AS TEXT)) AS DOUBLE PRECISION) ELSE 0 END), 0)`;
    selectParts.push(`${sumExpr} AS ${qCol}`);
    addedNumericCols.add(colName);
  };

  for (const assignment of Object.values(understanding.roleAssignments)) {
    addNumericSum(assignment.columnName);
  }
  // Include additional safe numeric dataset columns (up to 12 total) so custom/unmapped large datasets aggregate cleanly
  for (const col of tableProfile.columns) {
    if (addedNumericCols.size >= 12) break;
    if (col.category === "numeric" && !col.isSensitive && col.supported) {
      addNumericSum(col.name);
    }
  }

  const whereParts = [predicate];
  if (understanding.domainId === "sales_ecommerce") {
    const statusCol = understanding.roleAssignments.status?.columnName;
    if (statusCol && allowedCols.has(statusCol)) {
      const qStatus = quoteIdentifier(statusCol, allowedCols);
      whereParts.push(`LOWER(COALESCE(TRIM(CAST(${qStatus} AS TEXT)), '')) NOT IN ('cancelled','canceled','void','voided','failed','rejected','returned','refunded','chargeback')`);
    }
  }

  return `SELECT ${selectParts.join(", ")} FROM ${qualified} WHERE ${whereParts.join(" AND ")} GROUP BY ${dateGroupExpr} ORDER BY ${dateGroupExpr} ASC LIMIT 3660`;
}

function buildPreviousActiveDateSql(
  tableProfile: TableProfile,
  dateColumn: string,
  beforeDate: string
): string {
  const allowedTables = new Set([tableProfile.name]);
  const allowedCols = new Set(tableProfile.columns.map(c => c.name));
  const qualified = quoteQualifiedTable(tableProfile.schema, tableProfile.name, allowedTables);
  const qDate = quoteIdentifier(dateColumn, allowedCols);
  if (isTextStoredDateColumn(tableProfile, dateColumn)) {
    const colMeta = tableProfile.columns.find(c => c.name === dateColumn);
    const fmt = colMeta?.temporalStats?.detectedFormat;
    const expr = `TRIM(CAST(${qDate} AS TEXT))`;
    if (fmt === "dmy" || fmt === "mdy") {
      const slashNorm = `REPLACE(SPLIT_PART(${expr}, ' ', 1), '-', '/')`;
      const validGuard = `${expr} ~ '^[0-9]{1,2}[/-][0-9]{1,2}[/-][0-9]{4}'`;
      const normDateText = fmt === "dmy"
        ? `CONCAT(SPLIT_PART(${slashNorm}, '/', 3), '-', LPAD(SPLIT_PART(${slashNorm}, '/', 2), 2, '0'), '-', LPAD(SPLIT_PART(${slashNorm}, '/', 1), 2, '0'))`
        : `CONCAT(SPLIT_PART(${slashNorm}, '/', 3), '-', LPAD(SPLIT_PART(${slashNorm}, '/', 1), 2, '0'), '-', LPAD(SPLIT_PART(${slashNorm}, '/', 2), 2, '0'))`;
      return `SELECT MAX(${normDateText}) AS prev_date FROM ${qualified} WHERE ${validGuard} AND ${normDateText} < '${beforeDate}'`;
    }
    const normDateText = `REPLACE(SUBSTRING(${expr} FROM 1 FOR 10), '/', '-')`;
    const validGuard = `${expr} ~ '^[0-9]{4}[-/][0-9]{1,2}[-/][0-9]{1,2}'`;
    return `SELECT MAX(${normDateText}) AS prev_date FROM ${qualified} WHERE ${validGuard} AND ${normDateText} < '${beforeDate}'`;
  }
  return `SELECT TO_CHAR(MAX(CAST(${qDate} AS DATE)), 'YYYY-MM-DD') AS prev_date FROM ${qualified} WHERE CAST(${qDate} AS DATE) < DATE '${beforeDate}'`;
}

/**
 * Database-side read-only entry point: profiles the table via Stage 1 (or reuses an existing TableProfile),
 * builds safe read-only scoped queries without SELECT * or sensitive PII columns, and falls back to
 * database-side daily aggregation if a table exceeds MAX_SCOPED_ROWS.
 */
export async function runDynamicAnalysisWithExecutor(
  executor: ReadOnlyQueryExecutor,
  tableName: string,
  options: DynamicAnalysisOptions,
  precomputedTableProfile?: TableProfile
): Promise<{
  analysis: DynamicAnalysisResult;
  tableProfile: TableProfile;
  understanding: DomainTableUnderstanding;
  scopedRows: Array<Record<string, unknown>>;
}> {
  const timezone = assertValidTimezone(options.timezone || DEFAULT_TIMEZONE);

  const cacheKey = options.sessionCacheKey;
  if (cacheKey && options.forceRefresh) {
    clearSessionPerformanceCaches(cacheKey);
  }

  let tableProfile = precomputedTableProfile
    || (cacheKey && !options.forceRefresh ? getCachedTableProfile(cacheKey, tableName) || undefined : undefined);
  let detectedDomain: BusinessDomainId | null = options.domainId || null;

  if (!tableProfile) {
    const dbProfile = await profileDatabaseWithExecutor(executor, {
      selectedDomain: options.domainId || null,
      tableNames: [tableName],
      now: options.now,
      tableOverrides: options.overrides ? { [tableName]: options.overrides } : undefined
    });
    tableProfile = dbProfile.tables.find(t => t.name === tableName);
    if (!tableProfile) {
      throw new Error(`Table "${tableName}" was not found in the connected database.`);
    }
    if (cacheKey && !options.overrides) {
      setCachedTableProfile(cacheKey, tableProfile);
    }
    if (!detectedDomain) {
      detectedDomain = dbProfile.tableUnderstandings[tableName]?.domainId || dbProfile.suggestedDomain?.domainId || "sales_ecommerce";
    }
  }

  const domainId = detectedDomain || "sales_ecommerce";
  const understanding = understandTableForDomain(tableProfile, domainId, {
    isSelectedDomain: Boolean(options.domainId),
    overrides: options.overrides
  });

  const primaryDateRole = PRIMARY_DATE_ROLE_BY_DOMAIN[domainId];
  const fallbackTemporalCol = tableProfile.columns.find(c => c.category === "temporal" && !c.isSensitive)?.name;
  const dateColumn = understanding.roleAssignments[primaryDateRole]?.columnName
    || (options.includeAllDatasetColumns ? fallbackTemporalCol : undefined);
  const safeColumns = options.includeAllDatasetColumns
    ? getSafeDatasetColumns(tableProfile)
    : getSafeMappedColumns(tableProfile, understanding);

  // Anchor reporting & comparison windows to the dataset's actual dates when requested
  let effectiveOptions = options;
  if (options.anchorToDatasetDates && dateColumn && tableProfile.freshness.latestDate) {
    const latestDate = tableProfile.freshness.latestDate.slice(0, 10);
    const earliestDate = tableProfile.freshness.earliestDate?.slice(0, 10) || latestDate;
    let previousActiveDate: string | null = null;
    if ((options.comparisonPreset ?? "previous_day") === "previous_day") {
      const cachedPrev = cacheKey && !options.forceRefresh
        ? getCachedPreviousActiveDate(cacheKey, tableName, dateColumn, latestDate)
        : { hit: false as const };
      if (cachedPrev.hit) {
        previousActiveDate = cachedPrev.value;
      } else {
        try {
          const prevSql = buildPreviousActiveDateSql(tableProfile, dateColumn, latestDate);
          const prevRows = await executor(prevSql);
          const candidate = prevRows[0]?.prev_date;
          if (typeof candidate === "string" && /^\d{4}-\d{2}-\d{2}/.test(candidate.trim())) {
            previousActiveDate = candidate.trim().slice(0, 10);
          }
          if (cacheKey) {
            setCachedPreviousActiveDate(cacheKey, tableName, dateColumn, latestDate, previousActiveDate);
          }
        } catch {
          previousActiveDate = null;
        }
      }
    }
    effectiveOptions = buildDatasetAnchoredOptions({
      options,
      earliestDate,
      latestDate,
      previousActiveDate
    });
  }

  const period = buildPeriodWindow(effectiveOptions.periodStart, effectiveOptions.periodEnd, timezone);
  const comparison = resolveComparisonWindow(
    period,
    effectiveOptions.comparisonPreset ?? "previous_30_days",
    effectiveOptions.comparisonStart,
    effectiveOptions.comparisonEnd
  );

  if (tableProfile.isEmpty || safeColumns.length === 0 || (!dateColumn && !effectiveOptions.includeAllDatasetColumns)) {
    const analysis = assembleAnalysisResult(tableProfile, understanding, [], effectiveOptions, "scoped_records");
    return { analysis, tableProfile, understanding, scopedRows: [] };
  }

  if ((!dateColumn || (effectiveOptions.anchorToDatasetDates && !tableProfile.freshness.latestDate)) && effectiveOptions.includeAllDatasetColumns) {
    // Table has no date column or unprofiled text dates: fetch bounded read-only rows across all safe columns directly
    let resolvedProfile: TableProfile = tableProfile;
    const allowedTables = new Set([resolvedProfile.name]);
    const allowedCols = new Set(safeColumns);
    const qualified = quoteQualifiedTable(resolvedProfile.schema, resolvedProfile.name, allowedTables);
    const quotedCols = safeColumns.map(col => quoteIdentifier(col, allowedCols));
    const boundedSql = `SELECT ${quotedCols.join(", ")} FROM ${qualified} LIMIT ${MAX_SCOPED_ROWS}`;
    const rows = await executor(boundedSql);
    if (dateColumn && effectiveOptions.anchorToDatasetDates && rows.length > 0) {
      const colOrder = resolveDateColumnOrder(resolvedProfile, dateColumn, rows);
      const distinctDates = new Set<string>();
      for (const row of rows) {
        const key = toDateKeyInTimezone(row[dateColumn], timezone, colOrder);
        if (key) distinctDates.add(key);
      }
      const sortedDates = [...distinctDates].sort();
      if (sortedDates.length > 0) {
        const earliestIso = `${sortedDates[0]}T00:00:00.000Z`;
        const latestIso = `${sortedDates[sortedDates.length - 1]}T00:00:00.000Z`;
        const nowRef = effectiveOptions.now || new Date();
        const spanDays = Math.max(0, Math.round((Date.parse(latestIso) - Date.parse(earliestIso)) / 86_400_000));
        const ageHours = safeRound(Math.max(0, (nowRef.getTime() - Date.parse(latestIso)) / 3_600_000), 2);
        resolvedProfile = {
          ...resolvedProfile,
          freshness: {
            primaryDateColumn: dateColumn,
            earliestDate: earliestIso,
            latestDate: latestIso,
            ageHours,
            status: ageHours <= 48 ? "fresh" : ageHours <= 168 ? "recent" : "stale"
          },
          columns: resolvedProfile.columns.map(c =>
            c.name === dateColumn
              ? {
                  ...c,
                  category: "temporal",
                  temporalStats: {
                    earliest: earliestIso,
                    latest: latestIso,
                    spanDays,
                    freshnessHours: ageHours,
                    invalidDateCount: 0,
                    ambiguousDateCount: 0,
                    inferredFromText: true,
                    detectedFormat: colOrder || "iso_date"
                  }
                }
              : c
          )
        };
        effectiveOptions = buildDatasetAnchoredOptions({
          options: effectiveOptions,
          earliestDate: sortedDates[0],
          latestDate: sortedDates[sortedDates.length - 1],
          previousActiveDate: sortedDates.length >= 2 ? sortedDates[sortedDates.length - 2] : null
        });
      }
    }
    const analysis = assembleAnalysisResult(resolvedProfile, understanding, rows, effectiveOptions, "scoped_records");
    return { analysis, tableProfile: resolvedProfile, understanding, scopedRows: rows };
  }

  if (!dateColumn) {
    const analysis = assembleAnalysisResult(tableProfile, understanding, [], effectiveOptions, "scoped_records");
    return { analysis, tableProfile, understanding, scopedRows: [] };
  }

  const windowStart = computeHistoryStart(domainId, period, comparison);
  const windowEnd = period.end;
  const extraWarnings: string[] = [];

  // Fast path: reuse cached scoped/full rows for this session so switching Reference Period
  // or generating PDFs completes in milliseconds with zero redundant DB round-trips!
  const cachedRows = cacheKey && !options.forceRefresh
    ? getCachedTableRows({
        sessionKey: cacheKey,
        tableName: tableProfile.name,
        requiredColumns: safeColumns,
        windowStart,
        windowEnd
      })
    : null;

  let rows: Array<Record<string, unknown>> = [];
  let executionMode: "database_aggregate" | "scoped_records" = "scoped_records";

  if (cachedRows) {
    rows = cachedRows;
  } else if (cacheKey && tableProfile.rowCount > 0 && tableProfile.rowCount <= FULL_TABLE_CACHE_ROW_CAP) {
    // Small/medium table (<= 3,500 rows): fetch all safe columns in 1 single fast query
    // and cache for instant Reference Period & PDF reuse.
    const allSafeCols = getSafeDatasetColumns(tableProfile);
    const colsToFetch = allSafeCols.length > 0 ? allSafeCols : safeColumns;
    const allowedTables = new Set([tableProfile.name]);
    const allowedCols = new Set(colsToFetch);
    const qualified = quoteQualifiedTable(tableProfile.schema, tableProfile.name, allowedTables);
    const quotedCols = colsToFetch.map(col => quoteIdentifier(col, allowedCols));
    const singlePassSql = `SELECT ${quotedCols.join(", ")} FROM ${qualified} LIMIT ${FULL_TABLE_CACHE_ROW_CAP}`;
    try {
      rows = await executor(singlePassSql);
      setCachedTableRows({
        sessionKey: cacheKey,
        tableName: tableProfile.name,
        columns: colsToFetch,
        windowStart: null,
        windowEnd: null,
        isFullTable: true,
        rows
      });
    } catch {
      // Resilient fallback to lightweight DB-side daily aggregation if full-row payload fails
      executionMode = "database_aggregate";
      extraWarnings.push("Used database-side daily aggregation for fast, reliable analysis.");
      const aggSql = buildDatabaseAggregateFallbackSql(tableProfile, understanding, dateColumn, windowStart, windowEnd);
      rows = await executor(aggSql);
    }
  } else {
    // Check scoped row count first to keep large datasets & wide date ranges fast and crash-free
    let windowRowCount = tableProfile.rowCount;
    try {
      const countSql = buildWindowCountSql(tableProfile, dateColumn, windowStart, windowEnd);
      const countRows = await executor(countSql);
      const parsedCount = Number(countRows[0]?.row_count);
      if (Number.isFinite(parsedCount) && parsedCount >= 0) {
        windowRowCount = parsedCount;
      }
    } catch {
      extraWarnings.push("Window row-count precheck could not be executed; applying database-side aggregation for safety.");
      windowRowCount = MAX_SCOPED_ROWS + 1;
    }

    if (windowRowCount > SAFE_SCOPED_DETAIL_ROW_CAP) {
      executionMode = "database_aggregate";
      if (windowRowCount > MAX_SCOPED_ROWS) {
        extraWarnings.push(`Window contains ${windowRowCount.toLocaleString("en-US")} rows (above ${MAX_SCOPED_ROWS.toLocaleString("en-US")} detail cap); used database-side daily aggregation for safety and performance.`);
      } else {
        extraWarnings.push(`Window contains ${windowRowCount.toLocaleString("en-US")} rows; used database-side daily aggregation for fast response.`);
      }
      const aggSql = buildDatabaseAggregateFallbackSql(tableProfile, understanding, dateColumn, windowStart, windowEnd);
      rows = await executor(aggSql);
    } else if (windowRowCount > 0) {
      const scopedSql = buildScopedColumnsQuerySql(tableProfile, safeColumns, dateColumn, windowStart, windowEnd, SAFE_SCOPED_DETAIL_ROW_CAP);
      try {
        rows = await executor(scopedSql);
        if (cacheKey) {
          setCachedTableRows({
            sessionKey: cacheKey,
            tableName: tableProfile.name,
            columns: safeColumns,
            windowStart,
            windowEnd,
            isFullTable: false,
            rows
          });
        }
      } catch {
        // Automatic fallback to DB-side daily aggregation if wide-range detail query exceeds payload/timeout limits
        executionMode = "database_aggregate";
        extraWarnings.push("Large date range exceeded detail fetch budget; automatically switched to database-side daily aggregation.");
        const aggSql = buildDatabaseAggregateFallbackSql(tableProfile, understanding, dateColumn, windowStart, windowEnd);
        rows = await executor(aggSql);
      }
    }
  }

  const analysis = assembleAnalysisResult(tableProfile, understanding, rows, effectiveOptions, executionMode, extraWarnings);
  return { analysis, tableProfile, understanding, scopedRows: rows };
}

export async function runDynamicAnalysisForSession(
  session: Session,
  tableName: string,
  options: DynamicAnalysisOptions
) {
  const executor = createSessionQueryExecutor(session);
  const sessionCacheKey = options.sessionCacheKey ?? deriveSessionCacheKey(session);
  return runDynamicAnalysisWithExecutor(executor, tableName, {
    ...options,
    sessionCacheKey
  });
}
