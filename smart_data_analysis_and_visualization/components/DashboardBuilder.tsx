"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Activity, ArrowDown, ArrowUp, BarChart3, Check, Database, Download, Expand, GripVertical, LineChart as LineChartIcon, LoaderCircle, Pencil, PieChart as PieChartIcon, Plus, RotateCcw, Save, Sigma, Table2, Trash2, Sparkles, AlertCircle, CheckCircle2, X, LayoutGrid, Settings2 } from "lucide-react";
import CustomPanelView from "./CustomPanelView";
import ChartTypeGlyph from "./ChartTypeGlyph";
import VisualPanelBuilder from "./VisualPanelBuilder";
import { CategoryTick, ChartCategoryLegend, FullCategoryLabels, ScrollableChart, categoryAxisWidth } from "./ReadableCharts";
import type { CustomChart, CustomPanelSpec, DashboardFilter, DashboardPanel, DashboardPanelKind, GroupPoint, InvestigationBundle, OverviewData, TrendPoint } from "../lib/intelligence";

type Props = {
  bundle: InvestigationBundle;
  projectRef: string;
  overview: OverviewData;
  drivers: GroupPoint[];
  trend: TrendPoint[];
  filters: DashboardFilter[];
  onChangeFilters: (value: DashboardFilter[]) => void;
  onSelectGroup: (value: string | null) => void;
  filterBusy: boolean;
  filterError: string;
  lastUpdated: number | null;
  refreshVersion: number;
};
const colors = ["#55cfff", "#b5a0ff", "#f4b76b", "#61e0b0", "#f48fab", "#7b9dff", "#c8df72"];
const panelKinds: { value: DashboardPanelKind; label: string }[] = [
  { value: "kpi", label: "KPI overview" },
  { value: "trend", label: "Time-series chart" },
  { value: "drivers", label: "Category breakdown" },
  { value: "mix", label: "Category share" },
  { value: "table", label: "Data evidence table" }
];
function format(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2, notation: Math.abs(value) >= 1000000 ? "compact" : "standard" }).format(value);
}
function panelChartType(panel: DashboardPanel): CustomChart {
  if (panel.kind === "custom" && panel.spec) return panel.spec.chart;
  if (panel.kind === "trend") return panel.chart === "area" ? "area" : "line";
  if (panel.kind === "mix") return "pie";
  if (panel.kind === "drivers") return "bar";
  if (panel.kind === "table") return "table";
  return "kpi";
}
function defaultPanels(bundle: InvestigationBundle): DashboardPanel[] {
  // The snapshot is permanently visible with filters in one unified card.
  const panels: DashboardPanel[] = [];
  if (bundle.trend?.length) panels.push({ id: "trend", kind: "trend", title: "Performance over time", wide: false, chart: "line" });
  if (bundle.drivers?.length) {
    panels.push({ id: "drivers", kind: "drivers", title: "Category performance", wide: false, chart: "bar" });
    panels.push({ id: "mix", kind: "mix", title: "Contribution by category", wide: false, chart: "pie" });
  }
  panels.push({ id: "table", kind: "table", title: "Supporting evidence", wide: true, chart: "bar" });
  return panels;
}
export default function DashboardBuilder({ bundle, projectRef, overview, drivers, trend, filters, onChangeFilters, onSelectGroup, filterBusy, filterError, lastUpdated, refreshVersion }: Props) {
  const { plan } = bundle;
  const storageKey = "querypilot:dashboard-layout:" + projectRef + ":" + plan.table;
  const [title, setTitle] = useState("Dashboard");
  const [draftTitle, setDraftTitle] = useState("Dashboard");
  const [editingTitle, setEditingTitle] = useState(false);
  const [panels, setPanels] = useState<DashboardPanel[]>(() => defaultPanels(bundle));
  const [customPrompt, setCustomPrompt] = useState("");
  const [customTitle, setCustomTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [visualOpen, setVisualOpen] = useState(false);
  const [editingVisualId, setEditingVisualId] = useState<string | null>(null);
  const [toast, setToast] = useState<{message:string;type:"error"|"success"}|null>(null);
  const [loaded, setLoaded] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [filterField, setFilterField] = useState(plan.dimension || plan.dimensions[0] || "");
  const [filterChoice, setFilterChoice] = useState("");
  const [filterSearch, setFilterSearch] = useState("");
  const [filterChoices, setFilterChoices] = useState<string[]>([]);
  const [choicesLoading, setChoicesLoading] = useState(false);
  const [choicesError,setChoicesError] = useState("");

  useEffect(() => {
    setLoaded(false);
    setPanels(defaultPanels(bundle));
    setTitle("Dashboard");
    setDraftTitle("Dashboard");
    setEditingTitle(false);
    try {
      const value = localStorage.getItem(storageKey);
      if (value) {
        const stored: unknown = JSON.parse(value);
        if (stored && typeof stored === "object") {
          const item = stored as { title?: unknown; panels?: unknown };
          if (typeof item.title === "string" && item.title.length < 110) { setTitle(item.title); setDraftTitle(item.title); }
          if (Array.isArray(item.panels)) {
            const good: DashboardPanel[] = item.panels.filter(panel =>
              panel && panel.id !== "metrics" && typeof panel.id === "string" && typeof panel.title === "string" &&
              (panelKinds.some(kind => kind.value === panel.kind) ||
                (panel.kind === "custom" && panel.spec && typeof panel.spec.title === "string" && ["kpi","gauge","bullet","progress","thermometer","bar","column","grouped_bar","stacked_bar","stacked_100","lollipop","line","area","stacked_area","sparkline","combo","pie","donut","treemap","waffle","radar","histogram","box","density","violin","scatter","bubble","heatmap","correlation","funnel","waterfall","slope","bump","parallel","network","sankey","table","pivot"].includes(panel.spec.chart))) &&
              ["bar", "line", "area", "pie"].includes(panel.chart) &&
              typeof panel.wide === "boolean"
            ).slice(0, 12);
            if (good.length) setPanels(good);
          }
        }
      }
    } catch { /* Browser storage may be disabled */ }
    setLoaded(true);
  }, [storageKey]);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ title, panels }));
    } catch { /* Dashboard remains usable without browser storage */ }
  }, [loaded, storageKey, title, panels]);


  useEffect(()=>{
    if(!filterField || !plan.dimensions.includes(filterField)) return;
    const abort=new AbortController();
    const timer=window.setTimeout(async()=>{
      setChoicesError("");
      if(!filterChoices.length) setChoicesLoading(true);
      try{
        const response=await fetch("/api/smart-investigation",{
          method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({stage:"filter-options",table:plan.table,filterDimension:filterField,filterSearch}),
          signal:abort.signal
        });
        const result=await response.json();
        if(!response.ok) throw new Error(result.error || "Could not load filter categories.");
        if(abort.signal.aborted) return;
        const options=Array.isArray(result.data?.values)
          ? result.data.values.filter((value:unknown):value is string=>typeof value==="string"):[];
        setFilterChoices(options);
        setFilterChoice(current=>options.includes(current)?current:"");
      }catch(problem){
        if(!abort.signal.aborted){
          setChoicesError("Unable to refresh category options. Existing selections are preserved.");
        }
      }finally{
        if(!abort.signal.aborted)setChoicesLoading(false);
      }
    },filterSearch?350:0);
    return ()=>{window.clearTimeout(timer);abort.abort();};
  },[plan.table,filterField,filterSearch,refreshVersion]);
  function editPanel(id: string, updates: Partial<DashboardPanel>) {
    setPanels(items => items.map(panel => panel.id === id ? { ...panel, ...updates } : panel));
  }
  function shiftPanel(id: string, offset: number) {
    setPanels(items => {
      const index = items.findIndex(panel => panel.id === id);
      const to = index + offset;
      if (index < 0 || to < 0 || to >= items.length) return items;
      const updated = [...items];
      const [current] = updated.splice(index, 1);
      updated.splice(to, 0, current);
      return updated;
    });
  }
  function dropPanel(targetId: string) {
    if (!draggingId || draggingId === targetId) return;
    setPanels(items => {
      const from = items.findIndex(item => item.id === draggingId);
      const to = items.findIndex(item => item.id === targetId);
      if (from < 0 || to < 0) return items;
      const moved = [...items];
      const [panel] = moved.splice(from, 1);
      moved.splice(to, 0, panel);
      return moved;
    });
    setDraggingId(null);
  }
  useEffect(()=>{
    if (!toast) return;
    const timer=window.setTimeout(()=>setToast(null),6500);
    return ()=>window.clearTimeout(timer);
  },[toast]);

  async function createCustomPanel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!customPrompt.trim() || creating) return;
    if (panels.length>=12) {
      setToast({type:"error",message:"Maximum 12 panels. Remove one to create another."});
      return;
    }
    setCreating(true);
    try {
      const response=await fetch("/api/smart-dashboard-panel",{
        method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action:"create",table:plan.table,prompt:customPrompt.trim(),
          title:customTitle.trim()||undefined,filters})
      });
      const result=await response.json();
      if (!response.ok) throw new Error(result.error || "This dataset cannot create the requested panel.");
      if (!result.spec || !Array.isArray(result.data?.points)) throw new Error("Panel could not be verified.");
      setPanels(current=>[...current,{id:"panel-"+Date.now()+"-"+Math.random().toString(36).slice(2,6),
        kind:"custom",title:result.spec.title,wide:false,chart:"bar",spec:result.spec}]);
      setCustomPrompt("");
      setCustomTitle("");
      setToast({type:"success",message:"Your custom panel has been created."});
    } catch (problem) {
      setToast({type:"error",message:problem instanceof Error ? problem.message : "Unable to create panel."});
    } finally { setCreating(false); }
  }
  function openVisualBuilder(id: string | null = null) {
    setEditingVisualId(id);
    setVisualOpen(true);
  }
  function saveVisualPanel(spec: CustomPanelSpec, wide: boolean, position: number) {
    if (!editingVisualId && panels.length >= 12) {
      setToast({type:"error",message:"Maximum 12 panels. Remove one before adding another visualization."});
      return;
    }
    setPanels(current=>{
      const next=[...current];
      let updated:DashboardPanel;
      if (editingVisualId) {
        const originalIndex=next.findIndex(item=>item.id===editingVisualId);
        if (originalIndex<0) return current;
        const [existing]=next.splice(originalIndex,1);
        updated={...existing,kind:"custom",spec,title:spec.title,wide,chart:"bar"};
      } else {
        if (next.length>=12) return current;
        updated={id:"visual-"+Date.now()+"-"+Math.random().toString(36).slice(2,7),
          kind:"custom",spec,title:spec.title,wide,chart:"bar"};
      }
      // Positions are one-based and follow dashboard reading/DOM order.
      const requested=Number.isFinite(position)?Math.trunc(position):next.length+1;
      const insertionIndex=Math.max(0,Math.min(requested-1,next.length));
      next.splice(insertionIndex,0,updated);
      return next;
    });
    setVisualOpen(false);
    setEditingVisualId(null);
    setToast({type:"success",message:editingVisualId?"Visualization and position updated.":"Visualization added at position "+position+"."});
  }
  function saveDashboardTitle() {
    const value = draftTitle.trim();
    if (!value) {
      setToast({type:"error",message:"Please enter a dashboard name."});
      return;
    }
    setTitle(value);
    setEditingTitle(false);
    setToast({type:"success",message:"Dashboard name saved."});
  }
  function saveLayout() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({title,panels}));
      setToast({type:"success",message:"Dashboard layout saved in this browser."});
    } catch {
      setToast({type:"error",message:"Unable to save the layout in this browser."});
    }
  }
  function resetLayout() {
    const defaults = defaultPanels(bundle);
    setPanels(defaults);
    setTitle("Dashboard");
    setDraftTitle("Dashboard");
    setEditingTitle(false);
    setVisualOpen(false);
    setEditingVisualId(null);
    onChangeFilters([]);
    setToast({type:"success",message:"Dashboard layout and filters reset."});
  }
  const canTrend = (bundle.trend || []).length > 0;
  const label = plan.metric ? plan.metric.replace(/_/g, " ") : "record count";
  const metricValue = (point: GroupPoint | TrendPoint) => point.value;
  function renderPanel(panel: DashboardPanel) {
    if (panel.kind === "custom" && panel.spec) return <CustomPanelView table={plan.table} spec={panel.spec} filterDimension={plan.dimension} filters={filters} refreshVersion={refreshVersion} onSelectGroup={onSelectGroup}/>;
    if (panel.kind === "kpi") {
      return <div className="qp-kpi-grid">
        <div className="qp-kpi-card">
          <div className="qp-kpi-card-top"><span>Total records</span><span className="qp-kpi-card-icon"><Database size={17}/></span></div>
          <strong>{format(overview.records)}</strong>
          <small>{filters.length ? "Filtered selection" : "Current dataset"}</small>
        </div>
        <div className="qp-kpi-card">
          <div className="qp-kpi-card-top"><span>{plan.metric ? "Total " + label : "Analyzed records"}</span><span className="qp-kpi-card-icon"><Sigma size={17}/></span></div>
          <strong>{format(plan.metric ? overview.total : overview.records)}</strong>
          <small>{plan.metric ? "Aggregated metric" : "Record count"}</small>
        </div>
        <div className="qp-kpi-card">
          <div className="qp-kpi-card-top"><span>{plan.metric ? "Average " + label : "Connected columns"}</span><span className="qp-kpi-card-icon"><Activity size={17}/></span></div>
          <strong>{format(plan.metric ? overview.average : plan.columnCount)}</strong>
          <small>{plan.metric ? "Per non-null observation" : "Schema fields"}</small>
        </div>
      </div>;
    }
    if (panel.kind === "trend") {
      if (!trend.length) return <p className="qp-chart-empty">No usable date column or dated observations. Choose a dataset with a date field to enable trends.</p>;
      return <div className="qp-chart-wrap"><ResponsiveContainer width="100%" height={260}>
        {panel.chart === "area"
          ? <AreaChart data={trend}><CartesianGrid stroke="#273449" strokeDasharray="3 3"/><XAxis dataKey="period" tick={{fontSize:10}}/><YAxis tick={{fontSize:10}}/><Tooltip/><Area dataKey="value" name={label} fill="#6853a2" fillOpacity={.33} stroke="#b5a0ff" strokeWidth={2.5}/></AreaChart>
          : <LineChart data={trend}><CartesianGrid stroke="#edf3f2" strokeDasharray="3 3"/><XAxis dataKey="period" tick={{fontSize:10}}/><YAxis tick={{fontSize:10}}/><Tooltip/><Line dataKey="value" name={label} stroke="#55cfff" strokeWidth={2.5} dot={{r:3}}/></LineChart>}
      </ResponsiveContainer></div>;
    }
    if (panel.kind === "drivers") {
      if (!drivers.length) return <p className="qp-chart-empty">No categorical breakdown is available for this dataset.</p>;
      const axisWidth = categoryAxisWidth(drivers.map(item => item.label));
      return <><div className="qp-chart-wrap"><ScrollableChart minWidth={axisWidth + 340}><ResponsiveContainer width="100%" height={Math.max(260, Math.min(drivers.length, 10) * 58)}>
        <BarChart data={drivers.slice(0, 10)} layout="vertical" margin={{left:4,right:14}}>
          <CartesianGrid stroke="#edf3f2" strokeDasharray="3 3" horizontal={false}/>
          <XAxis type="number" tick={{fontSize:10}}/>
          <YAxis type="category" dataKey="label" width={axisWidth} interval={0} tick={<CategoryTick width={axisWidth}/>} tickLine={false}/>
          <Tooltip/>
          <Bar dataKey="value" name={label} fill="#f4b76b" radius={[0,5,5,0]}
            onClick={(entry) => {
              const data = entry as { payload?: { label?: string } };
              if (data.payload?.label) onSelectGroup(data.payload.label);
            }}
          />
        </BarChart>
      </ResponsiveContainer></ScrollableChart><FullCategoryLabels labels={drivers.slice(0, 10).map(item => item.label)}/></div><p className="qp-chart-caption">Select a bar to filter the connected metrics and time series.</p></>;
    }
    if (panel.kind === "mix") {
      if (!drivers.length) return <p className="qp-chart-empty">No category breakdown is available.</p>;
      if (drivers.some(item => item.value < 0) || drivers.every(item => item.value === 0)) {
        return <p className="qp-chart-empty">A share chart requires non-negative values with a positive total.</p>;
      }
      return <div className="qp-chart-wrap"><ResponsiveContainer width="100%" height={260}><PieChart>
        <Pie data={drivers.slice(0, 8)} dataKey="value" nameKey="label" cx="50%" cy="50%" innerRadius={62} outerRadius={100} paddingAngle={2}
          onClick={item => {
            const point = item as { label?: string; name?: string };
            const value = point.label || point.name;
            if (value) onSelectGroup(value);
          }}
        >
          {drivers.slice(0, 8).map((item, index) => <Cell key={item.label + index} fill={colors[index % colors.length]}/>)}
        </Pie><Tooltip/>
      </PieChart></ResponsiveContainer><ChartCategoryLegend rows={drivers.slice(0, 8)} onSelect={value => onSelectGroup(value)}/></div>;
    }
    return <div className="qp-evidence-scroll"><table><thead><tr><th>{plan.dimension || "Group"}</th><th>Records</th><th>{label}</th></tr></thead>
      <tbody>{drivers.length ? drivers.map((item, index) => <tr key={item.label + index} onClick={() => onSelectGroup(item.label)} className="qp-selectable-row"><td>{item.label}</td><td>{format(item.records)}</td><td>{format(metricValue(item))}</td></tr>)
        : <tr><td>All records</td><td>{format(overview.records)}</td><td>{format(plan.metric ? overview.total : overview.records)}</td></tr>}</tbody>
    </table></div>;
  }
  return <section className="qp-dashboard-builder">
    <div className="qp-dash-titlebar">
      <div className="qp-dash-title-content">
        <div className="qp-dash-title-row">
          {editingTitle ? (
            <>
              <input aria-label="Dashboard title" className="qp-dashboard-title qp-title-edit" maxLength={90}
                autoFocus value={draftTitle} onChange={event => setDraftTitle(event.target.value)}
                onKeyDown={event => {
                  if (event.key === "Enter") { event.preventDefault(); saveDashboardTitle(); }
                  if (event.key === "Escape") { setEditingTitle(false); setDraftTitle(title); }
                }}/>
              <button type="button" className="qp-title-icon-button qp-title-save" aria-label="Save dashboard name" title="Save name" onClick={saveDashboardTitle}><Check size={15}/></button>
              <button type="button" className="qp-title-icon-button" aria-label="Cancel editing dashboard name" title="Cancel" onClick={() => {setDraftTitle(title); setEditingTitle(false);}}><X size={14}/></button>
            </>
          ) : (
            <>
              <h2 className="qp-dashboard-title" title={title}>{title}</h2>
              <button type="button" className="qp-title-icon-button" aria-label="Edit dashboard name" title="Edit dashboard name" onClick={() => {setDraftTitle(title); setEditingTitle(true);}}><Pencil size={14}/></button>
            </>
          )}
        </div>
        <p><strong>{plan.table}</strong> <span className="qp-title-separator">·</span> Live metrics</p>
      </div>
      <div className="qp-dash-actions qp-dashboard-toolbar" role="toolbar" aria-label="Dashboard actions">
        <button type="button" onClick={saveLayout}><Save size={15}/> Save layout</button>
        <button type="button" onClick={() => window.print()}><Download size={15}/> Print / PDF</button>
        <button type="button" onClick={resetLayout}><RotateCcw size={15}/> Reset</button>
        <button type="button" className="qp-open-visual-builder" onClick={()=>openVisualBuilder()}><LayoutGrid size={16}/> Add visualization <Plus size={15}/></button>
      </div>
    </div>
    <section className="qp-snapshot-card qp-v2-metrics" aria-label="Performance snapshot">
      <header className="qp-snapshot-header">
        <div className="qp-snapshot-heading"><span className="qp-panel-kind-icon"><Activity size={17}/></span><h3>Performance snapshot</h3></div>
        <div className="qp-live-indicator" aria-live="polite">
          <span className="qp-live-dot"/>
          {filterError ? "Retrying updates" : filterBusy ? "Updating metrics…" : "Auto-updating · 10s"}
          {lastUpdated && <small>Updated {new Date(lastUpdated).toLocaleTimeString()}</small>}
        </div>
      </header>
      {renderPanel({id:"metrics",kind:"kpi",title:"Performance snapshot",wide:true,chart:"bar"})}
      </section>
    <details className="qp-v2-filter-drawer" >
      <summary><span>Refine dashboard</span><small>{filters.length ? filters.length+" active filters" : "All records"}</small></summary>
      <div className="qp-v2-filter-content"><div className="qp-filter-topline">
        <strong>Dashboard filters</strong>
        <span>Choose up to three dataset fields</span>
      </div>
      {plan.dimensions.length ? (
        <>
          <div className="qp-filter-controls">
            <label className="qp-filter-control">
              <span>Field</span>
              <select value={filterField} aria-label="Filter field" onChange={event=>{setFilterField(event.target.value);setFilterChoice("");setFilterSearch("");setFilterChoices([]);}}>
                {plan.dimensions.map(field=><option key={field} value={field}>{field.replace(/_/g," ")}</option>)}
              </select>
            </label>
            <label className="qp-filter-control qp-filter-search">
              <span>Find a category</span>
              <input value={filterSearch} maxLength={80} placeholder="Search available values" onChange={event=>setFilterSearch(event.target.value)}/>
            </label>
            <label className="qp-filter-control">
              <span>Value</span>
              <select aria-label="Filter category value" value={filterChoice} disabled={choicesLoading || !filterChoices.length}
                onChange={event=>setFilterChoice(event.target.value)}>
                <option value="">{choicesLoading ? "Loading values…" : "Choose a value"}</option>
                {filterChoices.map(value=><option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <button type="button" className="qp-filter-add" disabled={!filterChoice || !filterField || filterBusy ||
              (filters.length>=3 && !filters.some(filter=>filter.column===filterField))}
              onClick={()=>{
                const next=[...filters.filter(filter=>filter.column!==filterField),{column:filterField,value:filterChoice}];
                onChangeFilters(next);
              }}><Plus size={15}/> Apply filter</button>
          </div>
          {choicesError && <p className="qp-filter-choice-error" role="status">{choicesError}</p>}
          <div className="qp-active-filters">
            {filters.length ? filters.map(filter=><span className="qp-active-filter" key={filter.column}>
              <strong>{filter.column.replace(/_/g," ")}</strong><span title={filter.value}>{filter.value}</span>
              <button type="button" aria-label={"Remove filter "+filter.column} onClick={()=>onChangeFilters(filters.filter(item=>item.column!==filter.column))}><X size={13}/></button>
            </span>) : <span className="qp-filter-none">All data · No filters applied</span>}
            {filters.length>0 && <button type="button" className="qp-filter-clear" onClick={()=>onChangeFilters([])}>Clear all</button>}
          </div>
        </>
      ) : <p className="qp-filter-none">This table has no categorical fields available for filtering.</p>}
      {filterError && <div className="qp-alert" role="status">{filterError}</div>}
      </div>
    </details>
    <div className="qp-v2-panel-caption"><h3>Data visualizations</h3><span>{panels.length} panels · Drag to reorder</span></div>
    <div className="qp-dashboard-grid qp-v2-visual-grid" aria-busy={filterBusy}>
      {panels.map((panel, index) => <article key={panel.id} data-visual-kind={panel.kind} className={"qp-dashboard-panel" + (panel.wide ? " wide" : "") + (draggingId === panel.id ? " dragging" : "")} draggable onDragStart={() => setDraggingId(panel.id)} onDragOver={event => event.preventDefault()} onDrop={() => dropPanel(panel.id)} onDragEnd={() => setDraggingId(null)}>
        <div className="qp-panel-heading">
          <div className="qp-panel-title">
            <span className="qp-panel-kind-icon" aria-hidden="true">
              <ChartTypeGlyph chart={panelChartType(panel)} size={25}/>
            </span>
            <input value={panel.title} aria-label="Panel heading" maxLength={65} onChange={event => editPanel(panel.id, {title:event.target.value})}/>
          </div>
          <div className="qp-panel-actions">
            <span className="qp-panel-drag-hint" aria-label="Drag to reorder" title="Drag to reorder"><GripVertical size={15}/></span>
            {panel.kind === "custom" && panel.spec && <button type="button" title="Edit visualization" aria-label="Edit visualization" onClick={()=>openVisualBuilder(panel.id)}><Settings2 size={15}/></button>}
            {(panel.kind === "trend" || panel.kind === "drivers") && <select aria-label="Chart type" value={panel.chart} onChange={event => editPanel(panel.id,{chart:event.target.value as DashboardPanel["chart"]})}>
              {panel.kind === "trend" ? <><option value="line">Line</option><option value="area">Area</option></> : <option value="bar">Bars</option>}
            </select>}
            <button aria-label="Move panel up" title="Move up" disabled={index === 0} onClick={() => shiftPanel(panel.id,-1)}><ArrowUp size={15}/></button>
            <button aria-label="Move panel down" title="Move down" disabled={index === panels.length-1} onClick={() => shiftPanel(panel.id,1)}><ArrowDown size={15}/></button>
            <button aria-label="Change panel width" title="Toggle width" onClick={() => editPanel(panel.id,{wide:!panel.wide})}><Expand size={15}/></button>
            <button aria-label="Remove panel" title="Remove" onClick={() => setPanels(items => items.filter(p => p.id !== panel.id))}><Trash2 size={15}/></button>
          </div>
        </div>
        {renderPanel(panel)}
      </article>)}
    </div>
    {visualOpen && <VisualPanelBuilder key={plan.table+":"+(editingVisualId||"new")} table={plan.table} filters={filters}
      initialSpec={editingVisualId ? panels.find(panel=>panel.id===editingVisualId)?.spec||null : null}
      initialWide={Boolean(editingVisualId && panels.find(panel=>panel.id===editingVisualId)?.wide)}
      panelCount={panels.length}
      initialPosition={editingVisualId ? panels.findIndex(panel=>panel.id===editingVisualId)+1 : panels.length+1}
      atLimit={panels.length>=12}
      onClose={()=>{setVisualOpen(false);setEditingVisualId(null);}}
      onSave={saveVisualPanel}/>}
    <form className="qp-custom-create" onSubmit={createCustomPanel}>
      <div className="qp-custom-heading"><Sparkles size={18}/><strong>Create your own panel</strong></div>
      <input aria-label="Custom panel title" placeholder="Panel title (optional)" maxLength={65}
        value={customTitle} onChange={event=>setCustomTitle(event.target.value)}/>
      <div className="qp-custom-request">
        <textarea aria-label="Describe your panel" required maxLength={300} rows={2}
          value={customPrompt} onChange={event=>setCustomPrompt(event.target.value)}
          placeholder="Describe what you need, e.g. Average price by category or monthly revenue trend"/>
        <button type="submit" disabled={creating || !customPrompt.trim() || panels.length>=12}>
          {creating?<LoaderCircle size={17} className="spinning"/>:<Plus size={17}/>}
          {creating?"Building…":"Create panel"}
        </button>
      </div>
    </form>
    {toast && <div role={toast.type==="error"?"alert":"status"} className={"qp-floating-toast "+toast.type}>
      {toast.type==="error"?<AlertCircle size={19}/>:<CheckCircle2 size={19}/>}
      <span>{toast.message}</span>
      <button type="button" aria-label="Dismiss notification" onClick={()=>setToast(null)}><X size={16}/></button>
    </div>}
  </section>;
}
