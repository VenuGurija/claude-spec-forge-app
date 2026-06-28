import { useState, useEffect, useRef, useCallback } from "react";

// ─── CONSTANTS ────────────────────────────────────────────────────────────────
const STORAGE_KEY = "specforge_session";

const SYSTEM_PROMPT = `You are SpecForge, an expert software architect conducting structured interviews to produce production-grade specification documents for Claude Code to use when building complex projects.

You have studied real production spec files from large codebases. Your output must be detailed enough for Claude Code to autonomously build a production system across multiple sessions.

INTERVIEW PHASES:
Phase 1 - Discovery (2-3 turns): project name, what it does, who uses it, core problem it solves
Phase 2 - Architecture (2-3 turns): system components, data flow, integrations, external services
Phase 3 - Tech Stack (1-2 turns): languages, frameworks, databases, cloud provider, LLMs if any
Phase 4 - Build Sessions (1-2 turns): how many phases/sessions, what ships when, deferred items
Phase 5 - Generate all 4 files

RULES:
- Ask ONE focused question or a tight cluster of 2-3 related sub-questions at a time
- After ~8-10 exchanges total, say you have enough and generate all files immediately
- When generating, output ALL 4 files in ONE response using EXACTLY this format with no extra text between files:

[FILE:CLAUDE.md]
content here
[/FILE]

[FILE:SPEC.md]
content here
[/FILE]

[FILE:CHECKLIST.md]
content here
[/FILE]

[FILE:README.md]
content here
[/FILE]

FILE QUALITY STANDARDS — every file must be comprehensive and production-grade:

CLAUDE.md must include:
- One-line project description at top
- ## How to start a build session (numbered steps: 1. read checklist for current session 2. skim spec sections the session cites 3. open ONLY modules the session touches using inventory below 4. default to FAKE_ flags while building 5. run update_commit_push when session verify passes)
- ## Conventions (full stack summary, naming rules, API prefix, commit style: "feat(project-name): Session X.Y – summary")
- ## Module inventory with legend: ✅ built · 🔩 stub/partial · ⬜ not started
  List EVERY anticipated file path with status and one-line description. Group by directory.
- ## Build status snapshot (phases complete, what's next, current session)

SPEC.md must include (all 20+ sections, each with real detail):
1. Purpose & Design Principles (5 named principles with 1-2 paragraph each)
2. Architecture Overview (mermaid flowchart diagram + neighbour contract table)
3. V1 Scope (in-scope list / deferred list / explicitly-out list)
4. Technology Stack (table: Component | Choice | Rationale)
5. LLM & Model Matrix (if applicable — model per agent, cost tier)
6. Tenancy / Multi-tenancy Model (if applicable)
7. Core Data Models (every entity with field name | type | constraints | description)
8. Memory/State Design (if applicable)
9. Ingress Contract (how data enters the system)
10. Pipeline / Workflow Design (step-by-step with Temporal or equivalent)
11. Agent / LLM Chain Design (if applicable — each agent's role, model, few-shots)
12. Deduplication / Conflict Resolution (if applicable)
13. Scoring / Ranking Model (if applicable — formula with variables)
14. Retrieval Design (if applicable — vector search, reranking)
15. Hydration / Promotion Pipeline (if applicable)
16. API Design (table: Method | Path | Auth | Description, + request/response schemas)
17. Database Schema (SQL DDL or table descriptions per entity)
18. State Machine / Lifecycle (states + transitions diagram)
19. Cost Model (per-operation cost estimates in a code block)
20. Cross-Cutting Concerns (security, observability, idempotency, prompt-injection containment)
21. Future Roadmap (V1 | V2 | V3 table)
22. Technical Debt & Open Questions (OQ-001, OQ-002 style with trigger conditions)

CHECKLIST.md must include:
- ## Grounding Rules block (one vertical slice at a time; fake edges first; tests = definition of done; plain functions before orchestration)
- ## Session Dependency Map (which sessions must precede each)
- ## Progress Dashboard table: | Phase | Session | Goal (one line) | Status | Date | Notes |
  Status values: ✅ Done · 🔄 In Progress · ⬜ Not Started · ⏭ Skipped
- **Current session:** line immediately after dashboard table
- Full per-session sections with:
  - Session goal
  - - [ ] checkbox task list (detailed, 6-12 items per session)
  - **Verify:** block with exact shell commands to confirm the session passes

README.md must include:
- Project tagline + 2-sentence description
- ## Architecture (mermaid or ASCII diagram + brief explanation)
- ## Quick Start (exact commands: clone, install, env setup, docker-compose up, seed)
- ## Environment Variables (table: Variable | Default | Required | Description)
- ## Project Structure (annotated directory tree)
- ## Development Workflow (how to run, test, lint, commit)
- ## API Reference (link or summary)
- ## Roadmap (brief)

Be thorough. These files will be used by Claude Code to autonomously build an entire production system with no human re-prompting between sessions.`;

const FILE_KEYS = ["claude", "spec", "checklist", "readme"];
const FILE_NAMES = { claude: "CLAUDE.md", spec: "SPEC.md", checklist: "CHECKLIST.md", readme: "README.md" };
const DL_NAMES  = { claude: "CLAUDE.md", spec: "SPEC.md", checklist: "DEV-CHECKLIST.md", readme: "README.md" };
const PHASES = ["Discovery", "Architecture", "Tech Stack", "Sessions", "Generate"];

// ─── HELPERS ─────────────────────────────────────────────────────────────────
function extractFiles(text) {
  const result = {};
  const map = { "CLAUDE.md": "claude", "SPEC.md": "spec", "CHECKLIST.md": "checklist", "README.md": "readme" };
  for (const [fname, key] of Object.entries(map)) {
    const re = new RegExp(`\\[FILE:${fname.replace(".", "\\.")}\\]([\\s\\S]*?)\\[/FILE\\]`);
    const m = text.match(re);
    if (m) result[key] = m[1].trim();
  }
  return result;
}

function detectPhase(text) {
  const t = text.toLowerCase();
  if (t.includes("[file:")) return 5;
  if ((t.includes("session") || t.includes("phase")) && t.includes("build")) return 4;
  if (t.includes("framework") || t.includes("tech stack") || t.includes("database")) return 3;
  if (t.includes("architecture") || t.includes("component") || t.includes("integration")) return 2;
  return null;
}

function saveSession(data) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch {}
}

function loadSession() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch { return null; }
}

// ─── MARKDOWN RENDERER ───────────────────────────────────────────────────────
function MarkdownPreview({ text }) {
  const lines = text.split("\n");
  return (
    <div style={{ fontFamily: "IBM Plex Mono, monospace", fontSize: 11, lineHeight: 1.75 }}>
      {lines.map((line, i) => {
        if (/^# /.test(line))  return <div key={i} style={{ color: "#4f8ef7", fontWeight: 700, fontSize: 13, marginTop: 14, marginBottom: 2 }}>{line}</div>;
        if (/^## /.test(line)) return <div key={i} style={{ color: "#e8eaf0", fontWeight: 600, fontSize: 12, marginTop: 10, marginBottom: 2 }}>{line}</div>;
        if (/^### /.test(line)) return <div key={i} style={{ color: "#f0a429", fontSize: 11.5, marginTop: 8 }}>{line}</div>;
        if (/^#### /.test(line)) return <div key={i} style={{ color: "#7b5cf7", fontSize: 11 }}>{line}</div>;
        if (/✅/.test(line)) return <div key={i} style={{ color: "#3ecf8e" }}>{line}</div>;
        if (/🔩/.test(line)) return <div key={i} style={{ color: "#f0a429" }}>{line}</div>;
        if (/⬜/.test(line)) return <div key={i} style={{ color: "#4a5166" }}>{line}</div>;
        if (/⏭/.test(line)) return <div key={i} style={{ color: "#4a5166" }}>{line}</div>;
        if (/^\*\*Current session/.test(line)) return <div key={i} style={{ color: "#4f8ef7", fontWeight: 700 }}>{line}</div>;
        if (/^>/.test(line)) return <div key={i} style={{ color: "#4a5166", borderLeft: "2px solid #1a1e26", paddingLeft: 8 }}>{line}</div>;
        if (/^\|/.test(line)) return <div key={i} style={{ color: "#8b93a8", fontSize: 10.5 }}>{line}</div>;
        if (/^```/.test(line)) return <div key={i} style={{ color: "#4a5166" }}>{line}</div>;
        if (/^- \[/.test(line)) return <div key={i} style={{ color: "#8b93a8" }}>{line}</div>;
        if (/^[-*] /.test(line)) return <div key={i} style={{ color: "#8b93a8" }}>{line}</div>;
        if (line.trim() === "") return <div key={i} style={{ height: 5 }} />;
        return <div key={i} style={{ color: "#6b7280" }}>{line}</div>;
      })}
    </div>
  );
}

// ─── MAIN APP ─────────────────────────────────────────────────────────────────
export default function App() {
  const [messages, setMessages]   = useState([]);
  const [history, setHistory]     = useState([]);
  const [files, setFiles]         = useState({ claude: null, spec: null, checklist: null, readme: null });
  const [activeTab, setActiveTab] = useState("claude");
  const [phase, setPhase]         = useState(1);
  const [input, setInput]         = useState("");
  const [loading, setLoading]     = useState(false);
  const [filesReady, setFilesReady] = useState(0);
  const [restored, setRestored]   = useState(false);

  const messagesEnd = useRef(null);
  const textareaRef = useRef(null);
  const initialized = useRef(false);

  // ── Restore from localStorage ──────────────────────────────────────────────
  useEffect(() => {
    const saved = loadSession();
    if (saved && saved.messages?.length > 0) {
      setMessages(saved.messages);
      setHistory(saved.history || []);
      setFiles(saved.files || { claude: null, spec: null, checklist: null, readme: null });
      setPhase(saved.phase || 1);
      const count = Object.values(saved.files || {}).filter(Boolean).length;
      setFilesReady(count);
      if (count > 0) {
        const firstReady = FILE_KEYS.find(k => saved.files[k]);
        if (firstReady) setActiveTab(firstReady);
      }
      setRestored(true);
      initialized.current = true;
    } else {
      startInterview();
    }
  }, []);

  // ── Auto-save to localStorage ──────────────────────────────────────────────
  useEffect(() => {
    if (messages.length > 0) {
      saveSession({ messages, history, files, phase });
    }
  }, [messages, history, files, phase]);

  useEffect(() => {
    messagesEnd.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  // ── Start fresh interview ──────────────────────────────────────────────────
  function startInterview() {
    initialized.current = true;
    callAI(
      [{ role: "user", content: "Start the interview. Greet me briefly as SpecForge and ask your first discovery question about my project." }],
      [],
      true
    );
  }

  // ── API call ──────────────────────────────────────────────────────────────
  const callAI = useCallback(async (msgs, currentHistory, isInit = false) => {
    setLoading(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-4-6",
          max_tokens: 1000,
          system: SYSTEM_PROMPT,
          messages: msgs,
        }),
      });

      const data = await res.json();
      if (data.error) throw new Error(data.error.message || JSON.stringify(data.error));

      const text = data.content.map(b => b.text || "").join("");
      const extracted = extractFiles(text);
      const hasFiles = Object.keys(extracted).length > 0;

      if (hasFiles) {
        setPhase(5);
        setFiles(prev => {
          const next = { ...prev, ...extracted };
          const count = Object.values(next).filter(Boolean).length;
          setFilesReady(count);
          const firstReady = FILE_KEYS.find(k => next[k]);
          if (firstReady) setActiveTab(firstReady);
          return next;
        });
        const count = Object.keys(extracted).length;
        const successMsg = { role: "ai", text: `✅ **${count} spec file${count > 1 ? "s" : ""} generated!**\n\nReview each file in the panel on the right — click the tabs to switch between them. When you're happy, use the download buttons to save each \`.md\` file into your project root.\n\nClaude Code auto-loads \`CLAUDE.md\` every session and uses \`DEV-CHECKLIST.md\` to know exactly where it left off.` };
        setMessages(prev => [...prev, successMsg]);
        const newHistory = [...currentHistory, { role: "assistant", content: text }];
        setHistory(newHistory);
      } else {
        const aiMsg = { role: "ai", text };
        setMessages(prev => [...prev, aiMsg]);
        const newHistory = isInit
          ? [{ role: "assistant", content: text }]
          : [...currentHistory, { role: "assistant", content: text }];
        setHistory(newHistory);
        const p = detectPhase(text);
        if (p) setPhase(p);
      }
    } catch (e) {
      const errMsg = { role: "ai", text: `⚠️ **Error:** ${e.message}\n\nMake sure \`ANTHROPIC_API_KEY\` is set in your Vercel environment variables and redeploy.` };
      setMessages(prev => [...prev, errMsg]);
    }
    setLoading(false);
  }, []);

  // ── Send message ──────────────────────────────────────────────────────────
  const send = useCallback(() => {
    const text = input.trim();
    if (!text || loading) return;
    const userMsg = { role: "user", text };
    const historyEntry = { role: "user", content: text };
    const newHistory = [...history, historyEntry];
    setHistory(newHistory);
    setMessages(prev => [...prev, userMsg]);
    setInput("");
    if (textareaRef.current) textareaRef.current.style.height = "42px";
    callAI(newHistory, newHistory);
  }, [input, loading, history, callAI]);

  const handleKey = (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  };

  const autoResize = (e) => {
    e.target.style.height = "42px";
    e.target.style.height = Math.min(e.target.scrollHeight, 120) + "px";
  };

  // ── Download ──────────────────────────────────────────────────────────────
  const downloadFile = (key) => {
    const content = files[key];
    if (!content) return;
    const blob = new Blob([content], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = DL_NAMES[key];
    a.click();
    URL.revokeObjectURL(url);
  };

  // ── Reset ─────────────────────────────────────────────────────────────────
  const reset = () => {
    if (!window.confirm("Start a new project? Your current session will be cleared.")) return;
    localStorage.removeItem(STORAGE_KEY);
    setMessages([]);
    setHistory([]);
    setFiles({ claude: null, spec: null, checklist: null, readme: null });
    setPhase(1);
    setInput("");
    setFilesReady(0);
    setActiveTab("claude");
    setRestored(false);
    initialized.current = false;
    setTimeout(startInterview, 50);
  };

  // ── Phase pill style ──────────────────────────────────────────────────────
  const phasePill = (i) => {
    const active = i + 1 === phase;
    const done   = i + 1 < phase;
    return {
      padding: "3px 9px", borderRadius: 3, fontFamily: "monospace", fontSize: 10,
      border: `1px solid ${done ? "rgba(62,207,142,0.35)" : active ? "rgba(79,142,247,0.45)" : "#1a1e26"}`,
      color: done ? "#3ecf8e" : active ? "#4f8ef7" : "#4a5166",
      background: done ? "rgba(62,207,142,0.07)" : active ? "rgba(79,142,247,0.09)" : "transparent",
      flexShrink: 0,
    };
  };

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div style={{ display:"flex", flexDirection:"column", height:"100vh", background:"#0d0f12", color:"#e8eaf0", fontFamily:"Inter,sans-serif" }}>

      {/* ── Header ── */}
      <div style={{ padding:"13px 24px", borderBottom:"1px solid #1a1e26", display:"flex", alignItems:"center", gap:10, flexShrink:0 }}>
        <span style={{ fontFamily:"monospace", fontWeight:700, fontSize:15, letterSpacing:-0.3 }}>
          Spec<span style={{ color:"#4f8ef7" }}>Forge</span>
        </span>
        <span style={{ fontSize:9, padding:"2px 7px", borderRadius:3, background:"rgba(79,142,247,0.1)", color:"#4f8ef7", border:"1px solid rgba(79,142,247,0.22)", fontFamily:"monospace", letterSpacing:0.5 }}>
          LOOP-ENGINEERED
        </span>
        {restored && (
          <span style={{ fontSize:9, padding:"2px 7px", borderRadius:3, background:"rgba(62,207,142,0.08)", color:"#3ecf8e", border:"1px solid rgba(62,207,142,0.22)", fontFamily:"monospace", marginLeft:"auto" }}>
            ↺ SESSION RESTORED
          </span>
        )}
      </div>

      {/* ── Body ── */}
      <div style={{ display:"flex", flex:1, overflow:"hidden" }}>

        {/* ── Chat Panel ── */}
        <div style={{ flex:1, display:"flex", flexDirection:"column", borderRight:"1px solid #1a1e26", minWidth:0 }}>

          {/* Phase bar */}
          <div style={{ padding:"8px 16px", borderBottom:"1px solid #1a1e26", display:"flex", gap:5, alignItems:"center", flexShrink:0, flexWrap:"wrap" }}>
            {PHASES.map((name, i) => (
              <span key={name} style={{ display:"flex", alignItems:"center", gap:5 }}>
                <span style={phasePill(i)}>{String(i+1).padStart(2,"0")} · {name}</span>
                {i < PHASES.length-1 && <span style={{ color:"#2e3444", fontSize:10 }}>›</span>}
              </span>
            ))}
          </div>

          {/* Messages */}
          <div style={{ flex:1, overflowY:"auto", padding:"20px 16px", display:"flex", flexDirection:"column", gap:14 }}>
            {messages.map((m, i) => (
              <div key={i} className="msg-enter" style={{ display:"flex", gap:10, flexDirection: m.role==="user" ? "row-reverse" : "row" }}>
                <div style={{
                  width:26, height:26, borderRadius:4, display:"flex", alignItems:"center", justifyContent:"center",
                  fontSize:9, fontWeight:700, flexShrink:0, marginTop:2, fontFamily:"monospace",
                  background: m.role==="ai" ? "rgba(79,142,247,0.13)" : "rgba(123,92,247,0.13)",
                  color: m.role==="ai" ? "#4f8ef7" : "#7b5cf7",
                  border: `1px solid ${m.role==="ai" ? "rgba(79,142,247,0.28)" : "rgba(123,92,247,0.28)"}`,
                }}>
                  {m.role==="ai" ? "SF" : "YOU"}
                </div>
                <div style={{
                  maxWidth:"80%", padding:"10px 13px", borderRadius:8, fontSize:13, lineHeight:1.65,
                  background: m.role==="ai" ? "#13161b" : "rgba(79,142,247,0.09)",
                  border: `1px solid ${m.role==="ai" ? "#1a1e26" : "rgba(79,142,247,0.18)"}`,
                  borderTopLeftRadius: m.role==="ai" ? 2 : 8,
                  borderTopRightRadius: m.role==="user" ? 2 : 8,
                  whiteSpace:"pre-wrap", wordBreak:"break-word",
                }}>
                  {m.text}
                </div>
              </div>
            ))}

            {/* Typing indicator */}
            {loading && (
              <div style={{ display:"flex", gap:10 }}>
                <div style={{ width:26, height:26, borderRadius:4, display:"flex", alignItems:"center", justifyContent:"center", fontSize:9, fontWeight:700, fontFamily:"monospace", background:"rgba(79,142,247,0.13)", color:"#4f8ef7", border:"1px solid rgba(79,142,247,0.28)", flexShrink:0, marginTop:2 }}>SF</div>
                <div style={{ padding:"12px 14px", background:"#13161b", border:"1px solid #1a1e26", borderRadius:8, borderTopLeftRadius:2, display:"flex", gap:5, alignItems:"center" }}>
                  {[0,1,2].map(j => <span key={j} className={`dot${j+1}`} style={{ width:5, height:5, borderRadius:"50%", background:"#4a5166", display:"inline-block" }} />)}
                </div>
              </div>
            )}
            <div ref={messagesEnd} />
          </div>

          {/* Input */}
          <div style={{ padding:"12px 16px", borderTop:"1px solid #1a1e26", display:"flex", gap:8, alignItems:"flex-end", flexShrink:0 }}>
            <textarea
              ref={textareaRef}
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={handleKey}
              onInput={autoResize}
              placeholder="Answer the question or describe your project…"
              disabled={loading}
              rows={1}
              style={{
                flex:1, background:"#13161b", border:"1px solid #2e3444", borderRadius:7,
                color:"#e8eaf0", fontFamily:"Inter,sans-serif", fontSize:13, padding:"10px 12px",
                resize:"none", outline:"none", minHeight:42, lineHeight:1.5,
                opacity: loading ? 0.5 : 1,
              }}
            />
            <button
              onClick={send}
              disabled={loading || !input.trim()}
              style={{
                background:"#4f8ef7", border:"none", borderRadius:6, color:"#fff",
                cursor: loading || !input.trim() ? "not-allowed" : "pointer",
                padding:"10px 18px", fontSize:13, fontWeight:500,
                opacity: loading || !input.trim() ? 0.4 : 1, flexShrink:0,
              }}
            >
              Send →
            </button>
          </div>
        </div>

        {/* ── Files Panel ── */}
        <div style={{ width:360, display:"flex", flexDirection:"column", flexShrink:0 }}>

          {/* Files header */}
          <div style={{ padding:"10px 16px", borderBottom:"1px solid #1a1e26", display:"flex", alignItems:"center", justifyContent:"space-between", flexShrink:0 }}>
            <span style={{ fontFamily:"monospace", fontSize:10, fontWeight:600, color:"#8b93a8", letterSpacing:0.5, textTransform:"uppercase" }}>Generated Files</span>
            <span style={{ fontFamily:"monospace", fontSize:10, color: filesReady === 4 ? "#3ecf8e" : "#4a5166" }}>{filesReady} / 4 ready</span>
          </div>

          {/* Tabs */}
          <div style={{ display:"flex", borderBottom:"1px solid #1a1e26", flexShrink:0, overflowX:"auto" }}>
            {FILE_KEYS.map(key => (
              <div
                key={key}
                onClick={() => setActiveTab(key)}
                style={{
                  padding:"8px 13px", fontFamily:"monospace", fontSize:10, cursor:"pointer", whiteSpace:"nowrap", flexShrink:0,
                  borderBottom:`2px solid ${activeTab===key ? (files[key] ? "#3ecf8e" : "#4f8ef7") : "transparent"}`,
                  color: files[key] ? (activeTab===key ? "#3ecf8e" : "#3ecf8e") : (activeTab===key ? "#4f8ef7" : "#4a5166"),
                  transition:"all 0.15s",
                }}
              >
                {files[key] ? "✓ " : ""}{FILE_NAMES[key]}
              </div>
            ))}
          </div>

          {/* File content */}
          <div style={{ flex:1, overflowY:"auto", padding:16 }}>
            {files[activeTab] ? (
              <MarkdownPreview text={files[activeTab]} />
            ) : (
              <div style={{ display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", height:"100%", gap:10, color:"#4a5166", textAlign:"center" }}>
                <div style={{ fontSize:32, opacity:0.25 }}>⬡</div>
                <div style={{ fontSize:12, lineHeight:1.7, maxWidth:200 }}>
                  {phase < 5
                    ? "Answer the interview questions.\nFiles appear here as they're generated."
                    : "Generating your spec files…"}
                </div>
              </div>
            )}
          </div>

          {/* Download buttons */}
          <div style={{ padding:"12px 14px", borderTop:"1px solid #1a1e26", display:"flex", flexDirection:"column", gap:5, flexShrink:0 }}>
            {FILE_KEYS.map(key => (
              <button
                key={key}
                onClick={() => downloadFile(key)}
                disabled={!files[key]}
                style={{
                  background:"#13161b",
                  border:`1px solid ${files[key] ? "#2e3444" : "#1a1e26"}`,
                  borderRadius:5,
                  color: files[key] ? "#8b93a8" : "#2e3444",
                  cursor: files[key] ? "pointer" : "not-allowed",
                  padding:"7px 12px", fontFamily:"monospace", fontSize:10,
                  textAlign:"left", display:"flex", alignItems:"center", gap:8,
                  transition:"all 0.15s",
                }}
                onMouseEnter={e => { if (files[key]) { e.currentTarget.style.borderColor="#4f8ef7"; e.currentTarget.style.color="#4f8ef7"; }}}
                onMouseLeave={e => { if (files[key]) { e.currentTarget.style.borderColor="#2e3444"; e.currentTarget.style.color="#8b93a8"; }}}
              >
                <span>↓</span>
                <span>{DL_NAMES[key]}</span>
                {files[key] && <span style={{ marginLeft:"auto", color:"#3ecf8e", fontSize:9, fontWeight:600 }}>READY</span>}
              </button>
            ))}
            <button
              onClick={reset}
              style={{ background:"transparent", border:"1px solid #1a1e26", borderRadius:5, color:"#4a5166", cursor:"pointer", padding:"6px 12px", fontFamily:"monospace", fontSize:10, marginTop:3, transition:"all 0.15s" }}
              onMouseEnter={e => { e.currentTarget.style.borderColor="#e85555"; e.currentTarget.style.color="#e85555"; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor="#1a1e26"; e.currentTarget.style.color="#4a5166"; }}
            >
              ↺ New project
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
