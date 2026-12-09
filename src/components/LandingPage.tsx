"use client";

import { ArrowRight, BarChart3, Check, Database, FileText, LockKeyhole, ShieldCheck, BellRing, CalendarDays, Sparkles, Layers3, ChevronRight, Activity } from "lucide-react";

type LandingPageProps = { onStart: () => void };

const features = [
  {
    index: "01", label: "INTELLIGENCE", title: "Turn complex data into clear answers.",
    detail: "Explore your connected tables, ask questions in natural language, and build dashboards around the metrics that matter to your business.",
    points: ["Natural-language questions and SQL-backed answers", "Custom dashboards and flexible visualizations", "Dataset exploration and exportable results"],
    image: "/landing/smart-dashboard.svg", alt: "Illustration of the analytics workspace", Icon: BarChart3,
  },
  {
    index: "02", label: "AUTOMATION", title: "Stay ahead of every reporting cycle.",
    detail: "Move beyond manually checking spreadsheets. Schedule business reviews, compare performance across periods and keep a history of meaningful results.",
    points: ["Daily and weekly scheduled reports", "KPI monitoring and period comparisons", "Shareable HTML and PDF summaries"],
    image: "/landing/daily-reports.svg", alt: "Illustration of scheduled business reports", Icon: CalendarDays,
  },
  {
    index: "03", label: "RISK MONITORING", title: "Spot unusual activity sooner.",
    detail: "Review suspicious transactions and database changes in a dedicated fraud workspace. Explore the evidence and receive important notifications.",
    points: ["Database audit trails and incident review", "Unusual activity monitoring", "Email alerts and notification history"],
    image: "/landing/fraud-detection.svg", alt: "Illustration of fraud and security monitoring", Icon: ShieldCheck,
  },
];

const steps = [
  { number: "01", Icon: Database, title: "Connect your data", detail: "Authorize your Supabase project and select the datasets you want to explore." },
  { number: "02", Icon: Layers3, title: "Explore and understand", detail: "Ask questions, build dashboards, compare metrics and configure reporting schedules." },
  { number: "03", Icon: BellRing, title: "Stay informed", detail: "Review reports and incidents, and receive configured notifications when important events occur." },
];

export default function LandingPage({ onStart }: LandingPageProps) {
  function startConnection() {
    onStart();
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  return (
    <div className="qp-site-landing qp-public-landing">
      <div className="qp-public-strip" aria-label="Platform capabilities">
        <div className="qp-public-container qp-public-strip-inner">
          <span className="qp-public-strip-label">ONE CONNECTED WORKSPACE</span>
          <span><Sparkles size={17} /> AI analytics</span>
          <span><CalendarDays size={17} /> Scheduled reporting</span>
          <span><Activity size={17} /> Fraud monitoring</span>
          <span><Database size={17} /> Supabase integration</span>
        </div>
      </div>

      <section id="features" className="qp-public-container qp-public-platform" aria-labelledby="qp-platform-heading">
        <header className="qp-public-section-heading">
          <div>
            <span className="qp-public-eyebrow">01 / THE PLATFORM</span>
            <h2 id="qp-platform-heading">Everything you need to<br className="qp-public-desktop-break"/> <span>understand your business.</span></h2>
          </div>
          <p>Three specialized modules, one familiar workspace. Explore, automate and monitor your data without losing context.</p>
        </header>
        <div className="qp-public-feature-list">
          {features.map(({ index, label, title, detail, points, image, alt, Icon }, i) => (
            <article className={"qp-public-feature" + (i % 2 === 1 ? " qp-public-feature-reversed" : "")} key={index}>
              <div className="qp-public-feature-copy">
                <div className="qp-public-feature-label"><Icon size={19} strokeWidth={1.7}/><span>{index} / {label}</span></div>
                <h3>{title}</h3>
                <p>{detail}</p>
                <ul>{points.map(point => <li key={point}><Check size={15} strokeWidth={2}/>{point}</li>)}</ul>
              </div>
              <figure className="qp-public-feature-visual">
                <div className="qp-public-visual-top"><span><i/><i/><i/></span><small>PRODUCT ILLUSTRATION</small></div>
                <img src={image} alt={alt} width={800} height={600} loading="lazy" decoding="async"/>
              </figure>
            </article>
          ))}
        </div>
      </section>

      <section id="ask-ai" className="qp-public-ai" aria-labelledby="qp-public-ai-heading">
        <div className="qp-public-container qp-public-ai-inner">
          <div className="qp-public-feature-copy">
            <span className="qp-public-eyebrow">02 / ASK AI</span>
            <h2 id="qp-public-ai-heading">Your questions.<br/><span>Answers with evidence.</span></h2>
            <p>Choose a dataset and ask a business question in plain language. Inspect the underlying SQL, charts and results to understand where the answer comes from.</p>
            <div className="qp-public-ai-example">
              <span><Sparkles size={16}/> EXAMPLE QUESTION</span>
              <p>How did sales performance change compared with last month?</p>
              <small>Explore trends · Review SQL · Export results</small>
            </div>
            <button type="button" className="qp-public-text-link" onClick={startConnection}>Start exploring <ArrowRight size={17}/></button>
          </div>
          <figure className="qp-public-feature-visual">
            <div className="qp-public-visual-top"><span><i/><i/><i/></span><small>ASK AI / ILLUSTRATION</small></div>
            <img src="/landing/ask-ai.svg" alt="Illustration of an AI question translated into SQL and charts" width={800} height={600} loading="lazy" decoding="async"/>
          </figure>
        </div>
      </section>

      <section id="workflow" className="qp-public-container qp-public-workflow" aria-labelledby="qp-public-workflow-heading">
        <header className="qp-public-section-heading">
          <div><span className="qp-public-eyebrow">03 / GET STARTED</span><h2 id="qp-public-workflow-heading">From connection <span>to clarity.</span></h2></div>
          <p>A straightforward workflow, built around your own connected data.</p>
        </header>
        <ol className="qp-public-steps">
          {steps.map(({number, Icon, title, detail}) => (
            <li key={number}><div className="qp-public-step-top"><span>{number}</span><Icon size={23} strokeWidth={1.6}/><ChevronRight className="qp-public-step-arrow" size={18}/></div><h3>{title}</h3><p>{detail}</p></li>
          ))}
        </ol>
        <div className="qp-public-security"><LockKeyhole size={18}/><div><strong>Connected through Supabase authorization.</strong><p>Choose the projects you want to use through the existing secure connection flow.</p></div><FileText size={18} className="qp-public-security-end" aria-hidden="true"/></div>
      </section>

      <section className="qp-public-cta" aria-labelledby="qp-public-cta-heading">
        <div className="qp-public-container qp-public-cta-inner">
          <span className="qp-public-eyebrow">READY WHEN YOU ARE</span>
          <h2 id="qp-public-cta-heading">Make your next decision<br/><span>with more clarity.</span></h2>
          <p>Connect your Supabase project and bring your analytics, reporting and monitoring together.</p>
          <button type="button" className="qp-public-cta-button" onClick={startConnection}>Connect your workspace <ArrowRight size={18}/></button>
          <small><LockKeyhole size={14}/> Supabase authorization required</small>
        </div>
      </section>

      <footer className="qp-public-container qp-public-footer">
        <a href="#top" className="qp-public-footer-brand"><img src="/querypilot-logo.svg" alt="" width={32} height={32}/> Query<strong>Pilot</strong></a>
        <nav aria-label="Footer navigation"><a href="#features">Platform</a><a href="#ask-ai">Ask AI</a><a href="#workflow">Workflow</a></nav>
        <span>Business intelligence, connected.</span>
      </footer>
    </div>
  );
}
