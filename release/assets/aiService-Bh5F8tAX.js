import{s as S,a as j}from"./index-ggzT7z_Q.js";const N=()=>({summary:"",industry:"",businessModel:"",offerings:[],targetAudience:[],markets:[],competitors:[],usps:[],goals:[],marketInsights:[],brandVoice:"",keyTopics:[]}),x=[{key:"summary",label:"What the business does",hint:"Two or three sentences in plain words"},{key:"industry",label:"Industry",hint:"e.g. Industrial automation, Dental clinic, B2B SaaS"},{key:"businessModel",label:"Business model",hint:"e.g. B2B manufacturer selling through distributors"},{key:"offerings",label:"Products and services",list:!0,hint:"Main products or services"},{key:"targetAudience",label:"Target audience",list:!0,hint:"Who buys: roles, segments, company size"},{key:"markets",label:"Markets and locations",list:!0,hint:"Countries, regions or cities served"},{key:"competitors",label:"Competitors",list:!0,hint:"Names or domains"},{key:"usps",label:"Strengths (USPs)",list:!0,hint:"Why customers choose this business"},{key:"goals",label:"Goals from SEO",list:!0,hint:"e.g. More enquiries for product X, rank in Pune"},{key:"keyTopics",label:"Key topics and keywords",list:!0,hint:"Topics the site should be known for"},{key:"marketInsights",label:"Market insights",list:!0,hint:"Trends, seasonality, opportunities (AI suggestions, please check)"},{key:"brandVoice",label:"Brand voice",hint:"e.g. Expert and practical, friendly, formal"}],I=()=>{const e=S.getGlobalSettings().aiSettings;return!!e&&!!e.enabled&&!!((e.apiKey||"").trim()||(e.customEndpoint||"").trim())},L=I,E=e=>e.replace(/\s*—\s*/g,", ").replace(/\s+–\s+/g,", ").trim(),U=e=>(Array.isArray(e)?e:typeof e=="string"?e.split(/\n|;|,(?![^(]*\))/):[]).map(t=>E(String(t))).filter(Boolean).slice(0,12);function J(e){if(!e)return{queries:[],pages:[]};const t=new Map,c=new Map;for(const s of S.getGscMetrics(e)){s.query&&t.set(s.query,(t.get(s.query)||0)+(s.clicks||0)+(s.impressions||0)/50);const a=s.cleanPath||s.pageUrl;a&&c.set(a,(c.get(a)||0)+(s.clicks||0))}const i=(s,a)=>Array.from(s).sort((o,p)=>p[1]-o[1]).slice(0,a).map(o=>o[0]);return{queries:i(t,40),pages:i(c,20)}}async function C(e){if(!I())throw new Error("The built-in AI is not set up. Add an AI provider and key in Settings, AI, then try again.");const t=await j("site-scan?domain="+encodeURIComponent(e.domain)),c=J(e.websiteId),i=["You are a senior SEO strategist and market researcher. You write a short, factual business profile that monthly SEO reports will use.","Use the website content as the main source. Use your general knowledge of the industry for market insights and likely competitors, and keep those realistic.","Reply with JSON only (no markdown), with these keys:","summary (2 to 3 sentences), industry, businessModel, brandVoice (strings);","offerings, targetAudience, markets, competitors, usps, goals, keyTopics, marketInsights (arrays of short strings, at most 8 each).","goals: what this business most likely wants from organic search. marketInsights: trends, seasonality, demand drivers or opportunities in this market.","Plain text, no em dashes. Leave a value empty rather than guessing wildly."].join(`
`),s=`Business name: ${e.name||"(not given)"}
Domain: ${e.domain}
Website language: ${t.lang||"unknown"}
Site navigation: ${(t.nav||[]).join(" | ")}
Structured data types: ${(t.schemaTypes||[]).join(", ")||"none"}

Pages read:
${(t.pages||[]).map(r=>`URL: ${r.url}
Title: ${r.title}
Description: ${r.description}
Headings: ${(r.headings||[]).join(" | ")}
Text: ${String(r.text||"").slice(0,3500)}`).join(`

`)}
${c.queries.length?`
Top Google search queries for this site: ${c.queries.join(", ")}
Top pages by clicks: ${c.pages.join(", ")}`:""}
${e.current&&e.current.summary?`
Existing profile to improve (keep facts the user wrote unless the site contradicts them):
${JSON.stringify(e.current)}`:""}`;let a;try{a=await D.callModel(S.getGlobalSettings().aiSettings,i,s)}catch(r){throw new Error("The AI request failed: "+(r instanceof Error?r.message:String(r)))}const o=(a||"").replace(/```(?:json)?/gi,"").match(/\{[\s\S]*\}/);let p;try{p=JSON.parse(o?o[0]:"")}catch{throw new Error("The AI reply was not valid JSON. Please try again.")}const l=N();for(const r of x)l[r.key]=r.list?U(p[r.key]):E(String(p[r.key]??""));return{...l,source:"ai",analyzedAt:new Date().toISOString(),updatedAt:new Date().toISOString()}}const M=e=>{var t,c;return!!e&&!!(e.summary||e.industry||(t=e.offerings)!=null&&t.length||(c=e.targetAudience)!=null&&c.length)};function R(e){const t=e==null?void 0:e.business;if(!M(t))return"";const c=x.map(i=>{const s=t[i.key],a=Array.isArray(s)?s.join("; "):String(s||"");return a?`${i.label}: ${a}`:""}).filter(Boolean);return`Business profile of ${e.name} (${e.domain}):
${c.join(`
`)}`}class B{async callModel(t,c,i){var k,n,u,h,d,$,b,A,O,T;const s=(t.apiKey||"").trim(),a=t.temperature??.7,o=async(m,w)=>{var P;let f="";try{const y=await w.json();f=((P=y==null?void 0:y.error)==null?void 0:P.message)||(y==null?void 0:y.message)||""}catch{}throw new Error(`${m} returned HTTP ${w.status}${f?": "+f:""}`)};if(t.provider==="gemini"){const m=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${t.model||"gemini-2.5-flash"}:generateContent?key=${encodeURIComponent(s)}`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({systemInstruction:{parts:[{text:c}]},contents:[{parts:[{text:i}]}],generationConfig:{temperature:a}})});return m.ok||await o("Gemini",m),((d=(h=(u=(n=(k=(await m.json()).candidates)==null?void 0:k[0])==null?void 0:n.content)==null?void 0:u.parts)==null?void 0:h[0])==null?void 0:d.text)||""}if(t.provider==="anthropic"){const m=await fetch((($=t.customEndpoint)==null?void 0:$.trim())||"https://api.anthropic.com/v1/messages",{method:"POST",headers:{"Content-Type":"application/json","x-api-key":s,"anthropic-version":"2023-06-01","anthropic-dangerous-direct-browser-access":"true"},body:JSON.stringify({model:t.model||"claude-sonnet-5-5",max_tokens:2e3,system:c,messages:[{role:"user",content:i}],temperature:a})});return m.ok||await o("Anthropic",m),((await m.json()).content||[]).map(f=>f.text||"").join("")}const p=t.provider==="openrouter",l=((b=t.customEndpoint)==null?void 0:b.trim())||(p?"https://openrouter.ai/api/v1/chat/completions":"https://api.openai.com/v1/chat/completions"),r={"Content-Type":"application/json",Authorization:`Bearer ${s}`};p&&(r["HTTP-Referer"]=window.location.origin,r["X-Title"]="Sitelift SEO");const g=await fetch(l,{method:"POST",headers:r,body:JSON.stringify({model:t.model||(p?"openai/gpt-4o-mini":"gpt-4o-mini"),messages:[{role:"system",content:c},{role:"user",content:i}],temperature:a})});return g.ok||await o(p?"OpenRouter":"OpenAI",g),((T=(O=(A=(await g.json()).choices)==null?void 0:A[0])==null?void 0:O.message)==null?void 0:T.content)||""}async testConnection(t){if(!(t.apiKey||"").trim())throw new Error("Enter an API key first.");return(await this.callModel(t,"Reply with a short confirmation.","Reply exactly with: Sitelift AI connection OK")).trim()||"Connected (empty response)."}async generateTasks(t){const i=S.getSettings().aiSettings;if(!i||!i.enabled||!i.apiKey.trim())return[];const{website:s,monthStr:a,decliningPages:o,keywords:p,insights:l}=t,r=o.slice(0,4).map(n=>({path:n.cleanPath,loss:n.absoluteLoss,dropPct:n.dropPercentage,topLosingQueries:n.topLosingQueries.slice(0,2).map(u=>u.query)})),g=p.filter(n=>n.currentRank&&n.previousRank&&n.currentRank>n.previousRank).slice(0,4).map(n=>({keyword:n.keyword,currentRank:n.currentRank,previousRank:n.previousRank,page:n.rankedUrl||n.targetUrl||"any page"})),v=l.slice(0,3).map(n=>({title:n.title,severity:n.severity})),k=`You are a Senior Technical SEO Strategist for ${s.name} (${s.domain}).
${R(s)?R(s)+`
Plan activities that serve this business, its audience and its goals.
`:""}Based on REAL verified data:
- Top Declining URLs: ${JSON.stringify(r)}
- Tracked Keywords with SERP Drops: ${JSON.stringify(g)}
- High Severity Insights: ${JSON.stringify(v)}

Generate exactly 3 to 4 actionable, high-impact SEO activities for ${a}.
Respond in strict JSON format:
[
  {
    "title": "Specific action title",
    "description": "Clear step-by-step technical or content strategy to recover lost clicks",
    "type": "content_refresh" | "title_meta_improvement" | "internal_linking" | "ctr_optimization" | "technical_review",
    "priority": "critical" | "high" | "medium",
    "effort": "low" | "medium" | "high",
    "impact": "high" | "critical",
    "relatedPageUrl": "relative path or url",
    "relatedKeyword": "target keyword"
  }
]`;try{const u=(await this.callModel(i,"You are an expert SEO strategist. Output only JSON.",k)).replace(/^[^\[{]*/,"").replace(/```json/g,"").replace(/```/g,"").trim(),h=JSON.parse(u);if(Array.isArray(h)&&h.length>0)return h.map(d=>({id:`act-ai-${Date.now()}-${Math.random().toString(36).substr(2,6)}`,websiteId:s.id,title:d.title,description:d.description,type:d.type||"content_refresh",priority:d.priority||"high",effort:d.effort||"medium",impact:d.impact||"high",relatedPageUrl:d.relatedPageUrl?d.relatedPageUrl.startsWith("http")?d.relatedPageUrl:`https://${s.domain}${d.relatedPageUrl}`:void 0,relatedKeyword:d.relatedKeyword,month:a,status:"suggested",assignedUser:"AI SEO Assistant",dueDate:`${a}-25`,notes:"Synthesized via AI Engine using real GA4/GSC drop metrics.",createdAt:new Date().toISOString()}))}catch(n){console.warn("AI task generation failed, falling back to deterministic engine:",n)}return[]}async generateReportNarrative(t){const i=S.getSettings().aiSettings;if(!i||!i.enabled||!i.apiKey.trim())return null;const{website:s,monthStr:a,metrics:o}=t,p=`You are an SEO Director writing the Executive Summary for ${s.name} for ${a}.
Key Verified Metrics:
- Total GA4 Sessions: ${o.totalSessions.toLocaleString()} (Organic: ${o.organicSessions.toLocaleString()})
- GSC Organic Clicks: ${o.totalClicks.toLocaleString()} across ${o.totalImpressions.toLocaleString()} impressions (Avg CTR: ${o.avgCtr}%)
- Critical Declining URLs: ${o.topDecliningPages.map(l=>`${l.path} (-${l.loss} sessions)`).join(", ")||"None"}
- Top Dropped Keywords: ${o.topLosingKeywords.map(l=>`${l.keyword} (#${l.oldRank} -> #${l.newRank})`).join(", ")||"None"}
- Completed Tasks in Month: ${o.completedTasksCount}

Provide a concise, professional 2-3 paragraph executive summary and 3 strategic recommendations.
Respond in strict JSON format:
{
  "executiveSummary": "Paragraph 1 explaining overall traffic health and organic search momentum. Paragraph 2 detailing root causes of observed page declines and SERP movements. Paragraph 3 summarizing tactical execution.",
  "recommendations": [
    "Recommendation 1 with specific target",
    "Recommendation 2 with specific target",
    "Recommendation 3 with specific target"
  ]
}`;try{const r=(await this.callModel(i,"You are an expert SEO strategist. Output only JSON.",p)).replace(/^[^\[{]*/,"").replace(/```json/g,"").replace(/```/g,"").trim(),g=JSON.parse(r);if(g.executiveSummary&&Array.isArray(g.recommendations))return{executiveSummary:g.executiveSummary,recommendations:g.recommendations}}catch(l){console.warn("AI report narrative generation failed, falling back:",l)}return null}}const D=new B;export{x as B,C as a,L as b,R as c,D as d,N as e,M as h};
