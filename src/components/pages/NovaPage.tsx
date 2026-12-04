import { useEffect, useState } from "react";

type Status={cloud:string;desktop:string;shutdownEvidence:string;inferenceConfigured:boolean};
export function NovaPage() {
  const [locked,setLocked]=useState(true),[email,setEmail]=useState(""),[password,setPassword]=useState("");
  const [status,setStatus]=useState<Status|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [text,setText]=useState(""),[consent,setConsent]=useState(false),[messages,setMessages]=useState<{role:string;text:string}[]>([]);
  const [items,setItems]=useState<{id:number;kind:string;content:string}[]>([]);
  async function api(path:string,method="GET",body?:unknown) {
    const response=await fetch(`/api/nova/${path}`,{method,credentials:"same-origin",headers:{"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});
    const data=await response.json();
    if(!response.ok) { if(response.status===401) {setLocked(true);setMessages([]);setItems([]);setStatus(null);} throw new Error(data.error ?? "NOVA unavailable"); }
    return data;
  }
  async function refresh() {try {setStatus(await api("status"));setLocked(false);setError("");} catch(e) {setStatus(null);setError(String((e as Error).message));}}
  useEffect(()=>{void refresh();},[]);
  useEffect(()=>{if(locked)return;const timer=setInterval(()=>{void refresh();},30000);return ()=>clearInterval(timer);},[locked]);
  async function login(e:React.FormEvent) {e.preventDefault();setBusy(true);try {await api("login","POST",{email,password});setPassword("");await refresh();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  async function send(e:React.FormEvent) {e.preventDefault();setBusy(true);try{const reply=await api("chat","POST",{text,cloudConsent:consent});setMessages(m=>[...m,{role:"You",text},{role:"NOVA",text:reply.text}]);setText("");setError("");}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  async function save(message:string) {try{await api("sync","POST",{kind:"conversation",text:message,approved:true});setItems((await api("sync")).items);setError("");}catch(e){setError((e as Error).message);}}
  return <section className="mx-auto max-w-4xl px-6 py-24 text-white">
    <p className="text-cyan-300">KCxLabs · Private assistant</p><h1 className="text-4xl font-semibold">NOVA</h1>
    {error&&<p role="alert" className="my-4 text-amber-300">{error}</p>}
    {locked ? <form onSubmit={login} className="mt-8 grid max-w-md gap-4 rounded-xl border border-cyan-900 bg-slate-950 p-6">
      <h2 className="text-xl">Owner sign-in</h2><label>Email<input className="mt-1 w-full rounded bg-slate-800 p-3" type="email" autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)} required/></label>
      <label>NOVA password<input className="mt-1 w-full rounded bg-slate-800 p-3" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required/></label>
      <button disabled={busy} className="rounded bg-cyan-800 p-3">Unlock NOVA</button><p>No private conversations or device status are returned before authentication.</p>
    </form> : <div className="mt-6 space-y-5">
      <div className="rounded-xl border border-cyan-900 p-4"><p>{status?.cloud ?? "cloud_unavailable"} · {status?.desktop ?? "Desktop status unavailable"}</p><p>{status?.shutdownEvidence}</p><p>Computer operations are unavailable through this cloud chat.</p></div>
      <button onClick={()=>{void api("logout","POST",{}).then(()=>{setLocked(true);setMessages([]);setItems([]);setStatus(null);}).catch(e=>setError(e.message));}}>Lock / sign out</button>
      <button className="ml-6" onClick={()=>{if(window.confirm("Revoke every NOVA browser and device session?"))void api("revoke-all","POST",{}).then(()=>{setLocked(true);setMessages([]);setItems([]);setStatus(null);}).catch(e=>setError(e.message));}}>Revoke all NOVA sessions</button>
      {messages.map((m,i)=><article key={i} className="rounded-xl border border-slate-700 p-4"><strong>{m.role}</strong><p className="whitespace-pre-wrap">{m.text}</p><button onClick={()=>void save(`${m.role}: ${m.text}`)}>Approve saving this message to cloud history</button></article>)}
      <form onSubmit={send} className="space-y-3"><label className="block"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> Send my entered message to Gemini. Free-tier content may be used to improve Google products. Do not include private credentials.</label>
      <textarea aria-label="Message NOVA" maxLength={8000} value={text} onChange={e=>setText(e.target.value)} className="w-full rounded bg-slate-900 p-4"/>
      <button disabled={busy||!consent||!text.trim()||!status?.inferenceConfigured} className="rounded bg-cyan-800 p-3 disabled:opacity-50">Send to NOVA</button></form>
      <button onClick={()=>void api("sync").then(d=>setItems(d.items)).catch(e=>setError(e.message))}>Load approved cloud history</button>
      {items.map(item=><article key={item.id} className="border border-slate-700 p-3"><p className="whitespace-pre-wrap">{item.content}</p><button onClick={()=>void api("sync","DELETE",{id:Number(item.id)}).then(()=>setItems(v=>v.filter(x=>x.id!==item.id))).catch(e=>setError(e.message))}>Delete saved item</button></article>)}
    </div>}
    <details className="mt-10 rounded-xl border border-slate-700 p-5"><summary>Offline Guide and setup status</summary><p className="mt-4">NOVA Cloud is a private KCxLabs assistant designed to run without your PC. Unlock with the owner email and your separate NOVA password. Credentials are verified server-side; sessions expire after twelve hours and can be revoked. Local development does not activate production.</p><p>Chat needs a server-side Gemini key from a confirmed free-tier project and an explicitly selected model. The local cap is fifty requests per UTC day; quota errors stop requests with no paid fallback. Configuration cannot independently prove Google billing state: confirm it in AI Studio before deployment.</p><p>Messages stay in this page until you approve saving individual messages. Only approved saved text is synchronized; local files and PC secrets are never uploaded automatically. Saved items are not automatically sent to Gemini in this first stage. Example: ask for a project plan and save only the approved plan.</p><p>Desktop availability comes from authenticated heartbeats. A missing heartbeat means disconnected, not proof of shutdown. A reported shutdown is shown separately. Device commands, email, native cloud voice, mobile background notifications, internet calls and persistent-connection coordination remain pending. Guardian baseline changes are never made here.</p><p>If locked out, wait ten minutes after repeated attempts, verify owner configuration, or revoke sessions through the reviewed database recovery procedure. Cloud unavailable means check the enabled flag, database migration, server configuration and provider quota. Related: desktop Guardian, Android Calls, Connection and Permissions.</p></details>
  </section>;
}
