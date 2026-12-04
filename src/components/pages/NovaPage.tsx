import { useEffect, useState } from "react";

type Status={cloud:string;desktop?:string;shutdownEvidence?:string;inferenceConfigured:boolean;isOwner:boolean;mustChangePassword?:boolean};
type ManagedUser={id:number;email:string;label:string;enabled:boolean;daily_limit:number;created:string};
export function NovaPage() {
  const [locked,setLocked]=useState(true),[email,setEmail]=useState(""),[password,setPassword]=useState("");
  const [status,setStatus]=useState<Status|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [text,setText]=useState(""),[consent,setConsent]=useState(false),[messages,setMessages]=useState<{role:string;text:string}[]>([]);
  const [items,setItems]=useState<{id:number;kind:string;content:string}[]>([]);
  const [users,setUsers]=useState<ManagedUser[]>([]),[usersLoaded,setUsersLoaded]=useState(false);
  const [newUser,setNewUser]=useState({email:"",label:"",password:"",daily_limit:10});
  const [resetTarget,setResetTarget]=useState<{id:number;password:string}|null>(null);
  const [currentPassword,setCurrentPassword]=useState("");
  const [newPassword,setNewPassword]=useState("");
  const [confirmPassword,setConfirmPassword]=useState("");
  const [notice,setNotice]=useState("");

  async function api(path:string,method="GET",body?:unknown) {
    const response=await fetch(`/api/nova/${path}`,{method,credentials:"same-origin",headers:{"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});
    const data=await response.json();
    if(!response.ok){if(response.status===401){setLocked(true);setMessages([]);setItems([]);setStatus(null);setUsers([]);setUsersLoaded(false);}throw new Error(data.error??"NOVA unavailable");}
    return data;
  }
  async function refresh(){try{const s=await api("status");setStatus(s);setLocked(false);setError("");}catch(e){setStatus(null);setError(String((e as Error).message));}}
  async function loadUsers(){try{const d=await api("users");setUsers(d.users);setUsersLoaded(true);}catch(e){setError((e as Error).message);}}
  useEffect(()=>{void refresh();},[]);
  useEffect(()=>{if(locked)return;const t=setInterval(()=>{void refresh();},30000);return()=>clearInterval(t);},[locked]);
  useEffect(()=>{if(!locked&&status?.isOwner&&!usersLoaded)void loadUsers();},[locked,status?.isOwner]);
  async function login(e:React.FormEvent){e.preventDefault();setBusy(true);try{await api("login","POST",{email,password});setPassword("");await refresh();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  async function changePassword(e:React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");

    if (newPassword.length < 8 || newPassword.length > 1024) {
      setError("Password must contain 8-1024 characters.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setError("New passwords do not match.");
      return;
    }

    if (currentPassword === newPassword) {
      setError("New password must differ from the temporary password.");
      return;
    }

    setBusy(true);

    try {
      await api("change-password","POST",{currentPassword,newPassword});
      setPassword("");
      setMessages([]);
      setItems([]);
      setStatus(null);
      setLocked(true);
      setNotice("Password changed successfully. Sign in with your new password.");
    } catch(e) {
      setError((e as Error).message);
    } finally {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setBusy(false);
    }
  }

  async function send(e:React.FormEvent){e.preventDefault();setBusy(true);try{const reply=await api("chat","POST",{text,cloudConsent:consent});setMessages(m=>[...m,{role:"You",text},{role:"NOVA",text:reply.text}]);setText("");setError("");}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  async function save(message:string){try{await api("sync","POST",{kind:"conversation",text:message,approved:true});setItems((await api("sync")).items);setError("");}catch(e){setError((e as Error).message);}}
  async function userAction(action:string,id:number,extra?:Record<string,unknown>){
    try{await api("users","POST",{action,id,...extra});await loadUsers();setError("");}catch(e){setError((e as Error).message);}
  }
  async function createUser(e:React.FormEvent){e.preventDefault();setBusy(true);
    try{await api("users","POST",{action:"create",...newUser});setNewUser({email:"",label:"",password:"",daily_limit:10});await loadUsers();setError("");}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <section className="mx-auto max-w-4xl px-6 py-24 text-white">
    <p className="text-cyan-300">KCxLabs · Private assistant</p><h1 className="text-4xl font-semibold">NOVA</h1>
    {error&&<p role="alert" className="my-4 text-amber-300">{error}</p>}
    {notice&&<p role="status" className="my-4 text-green-300">{notice}</p>}
    {locked?<form onSubmit={login} className="mt-8 grid max-w-md gap-4 rounded-xl border border-cyan-900 bg-slate-950 p-6">
      <h2 className="text-xl">Sign in</h2>
      <label>Email<input className="mt-1 w-full rounded bg-slate-800 p-3" type="email" autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)} required/></label>
      <label>NOVA password<input className="mt-1 w-full rounded bg-slate-800 p-3" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required/></label>
      <button disabled={busy} className="rounded bg-cyan-800 p-3">Unlock NOVA</button>
      <p className="text-slate-400 text-sm">No private conversations or device status are returned before authentication.</p>
    </form>:status?.mustChangePassword?<form onSubmit={changePassword} className="mt-8 grid max-w-md gap-4 rounded-xl border border-cyan-900 bg-slate-950 p-6">
      <h2 className="text-xl font-semibold">Change your password</h2>
      <p className="text-sm text-slate-400">You must replace your temporary password before accessing NOVA.</p>

      <label>Temporary password
        <input className="mt-1 w-full rounded bg-slate-800 p-3" type="password" autoComplete="current-password" value={currentPassword} onChange={e=>setCurrentPassword(e.target.value)} required maxLength={1024}/>
      </label>

      <label>New private password
        <input className="mt-1 w-full rounded bg-slate-800 p-3" type="password" autoComplete="new-password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} required minLength={8} maxLength={1024}/>
      </label>

      <label>Confirm new password
        <input className="mt-1 w-full rounded bg-slate-800 p-3" type="password" autoComplete="new-password" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} required minLength={8} maxLength={1024}/>
      </label>

      <button disabled={busy} className="rounded bg-cyan-800 p-3 disabled:opacity-50">Change password</button>

      <button type="button" disabled={busy} className="rounded bg-slate-700 p-3" onClick={()=>{void api("logout","POST",{}).then(()=>{setCurrentPassword("");setNewPassword("");setConfirmPassword("");setStatus(null);setLocked(true);setError("");}).catch(e=>setError(e.message));}}>Sign out</button>

    </form>:<div className="mt-6 space-y-5">
      <div className="rounded-xl border border-cyan-900 p-4">
        <p>{status?.cloud??"cloud_unavailable"} {status?.isOwner&&<span> · {status?.desktop??"Desktop status unavailable"} <span className="text-cyan-400">[owner]</span></span>}</p>
        {status?.isOwner&&<p className="text-sm text-slate-400">{status?.shutdownEvidence}</p>}
        <p className="text-sm text-slate-400">Computer operations are unavailable through cloud chat.</p>
      </div>
      <div className="flex gap-4 flex-wrap">
        <button className="rounded bg-slate-700 px-4 py-2" onClick={()=>{void api("logout","POST",{}).then(()=>{setLocked(true);setMessages([]);setItems([]);setStatus(null);setUsers([]);setUsersLoaded(false);}).catch(e=>setError(e.message));}}>Lock / sign out</button>
        {status?.isOwner&&<button className="rounded bg-slate-700 px-4 py-2" onClick={()=>{if(window.confirm("Revoke every NOVA browser and device session?"))void api("revoke-all","POST",{}).then(()=>{setLocked(true);setMessages([]);setItems([]);setStatus(null);setUsers([]);setUsersLoaded(false);}).catch(e=>setError(e.message));}}>Revoke all sessions</button>}
      </div>
      {messages.map((m,i)=><article key={i} className="rounded-xl border border-slate-700 p-4"><strong>{m.role}</strong><p className="whitespace-pre-wrap">{m.text}</p><button className="mt-2 text-sm text-cyan-400" onClick={()=>void save(`${m.role}: ${m.text}`)}>Approve saving this message to cloud history</button></article>)}
      <form onSubmit={send} className="space-y-3">
        <label className="block text-sm"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> Send my entered message to Gemini. Free-tier content may be used to improve Google products. Do not include private credentials.</label>
        <textarea aria-label="Message NOVA" maxLength={8000} value={text} onChange={e=>setText(e.target.value)} className="w-full rounded bg-slate-900 p-4" rows={4}/>
        <button disabled={busy||!consent||!text.trim()||!status?.inferenceConfigured} className="rounded bg-cyan-800 px-4 py-2 disabled:opacity-50">Send to NOVA</button>
      </form>
      <button className="rounded bg-slate-700 px-4 py-2" onClick={()=>void api("sync").then(d=>setItems(d.items)).catch(e=>setError(e.message))}>Load approved cloud history</button>
      {items.map(item=><article key={item.id} className="border border-slate-700 p-3"><p className="whitespace-pre-wrap text-sm">{item.content}</p><button className="mt-1 text-sm text-red-400" onClick={()=>void api("sync","DELETE",{id:Number(item.id)}).then(()=>setItems(v=>v.filter(x=>x.id!==item.id))).catch(e=>setError(e.message))}>Delete saved item</button></article>)}
      {status?.isOwner&&<section className="mt-8 rounded-xl border border-indigo-900 bg-slate-950 p-5 space-y-5">
        <h2 className="text-xl font-semibold text-indigo-300">Manage Users</h2>
        <p className="text-sm text-slate-400">Owner-only. Invited users share the 50 req/day Gemini cap. No public registration.</p>
        <form onSubmit={createUser} className="grid gap-3 max-w-lg">
          <h3 className="font-medium">Create account</h3>
          <input className="rounded bg-slate-800 p-2 text-sm" type="email" placeholder="Email" value={newUser.email} onChange={e=>setNewUser(u=>({...u,email:e.target.value}))} required/>
          <input className="rounded bg-slate-800 p-2 text-sm" type="text" placeholder="Display name" value={newUser.label} onChange={e=>setNewUser(u=>({...u,label:e.target.value}))} required/>
          <input className="rounded bg-slate-800 p-2 text-sm" type="password" placeholder="Password (min 8 chars)" value={newUser.password} onChange={e=>setNewUser(u=>({...u,password:e.target.value}))} required minLength={8}/>
          <label className="text-sm flex items-center gap-2">Daily Gemini limit (1–50):<input className="rounded bg-slate-800 p-1 w-20 text-sm" type="number" min={1} max={50} value={newUser.daily_limit} onChange={e=>setNewUser(u=>({...u,daily_limit:Number(e.target.value)}))}/></label>
          <button disabled={busy} className="rounded bg-indigo-700 px-4 py-2 text-sm">Create user</button>
        </form>
        {usersLoaded&&users.length===0&&<p className="text-sm text-slate-400">No invited users yet.</p>}
        {users.map(u=><div key={u.id} className="rounded-lg border border-slate-700 p-4 space-y-2">
          <div className="flex flex-wrap gap-3 items-start justify-between">
            <div>
              <p className="font-medium">{u.label}</p>
              <p className="text-sm text-slate-400">{u.email} · limit {u.daily_limit}/day · {u.enabled?"enabled":"disabled"}</p>
              <p className="text-xs text-slate-500">Created {new Date(u.created).toLocaleDateString()}</p>
            </div>
            <div className="flex flex-wrap gap-2 text-sm">
              {u.enabled?<button className="rounded bg-slate-700 px-3 py-1" onClick={()=>void userAction("disable",u.id)}>Disable</button>
                        :<button className="rounded bg-slate-700 px-3 py-1" onClick={()=>void userAction("enable",u.id)}>Enable</button>}
              <button className="rounded bg-slate-700 px-3 py-1" onClick={()=>void userAction("revoke-sessions",u.id)}>Revoke sessions</button>
              <button className="rounded bg-slate-700 px-3 py-1" onClick={()=>setResetTarget({id:u.id,password:""})}>Reset password</button>
              <button className="rounded bg-red-900 px-3 py-1" onClick={()=>{if(window.confirm(`Delete ${u.label} and all their data?`))void userAction("delete",u.id);}}>Delete</button>
            </div>
          </div>
          {resetTarget?.id===u.id&&<form className="flex gap-2" onSubmit={e=>{e.preventDefault();void userAction("reset-password",u.id,{password:resetTarget.password}).then(()=>setResetTarget(null));}}>
            <input className="rounded bg-slate-800 p-2 text-sm flex-1" type="password" placeholder="New password (min 8 chars)" value={resetTarget.password} onChange={e=>setResetTarget(r=>r?{...r,password:e.target.value}:null)} required minLength={8}/>
            <button className="rounded bg-indigo-700 px-3 py-1 text-sm">Set password</button>
            <button type="button" className="rounded bg-slate-700 px-3 py-1 text-sm" onClick={()=>setResetTarget(null)}>Cancel</button>
          </form>}
        </div>)}
      </section>}
    </div>}
    <details className="mt-10 rounded-xl border border-slate-700 p-5"><summary>Offline Guide and setup status</summary>
      <div className="mt-4 space-y-3 text-sm text-slate-300">
        <p><strong>What NOVA Cloud is:</strong> A private KCxLabs assistant designed to run without your PC. Unlock with your email and NOVA password. Credentials are verified server-side; sessions expire after twelve hours and can be revoked. Local development does not activate production.</p>
        <p><strong>Chat:</strong> Needs a server-side Gemini key from a confirmed free-tier project and an explicitly selected model. The shared cap is fifty Gemini requests per UTC day across all accounts; hitting it stops requests with no paid fallback. Messages stay on this page until you approve saving individual messages. Only approved saved text is synchronized; local files and PC secrets are never uploaded automatically.</p>
        <p><strong>User accounts (owner only):</strong> The owner can create invited user accounts from the Manage Users section. Each user gets an independent conversation history and cloud sync storage that is invisible to other users and to the owner. Users cannot access owner conversations, files, devices, computer controls, or the user management panel. Users share the owner's 50 req/day Gemini cap but each has an individual sub-limit (default 10/day, configurable 1–50). No public registration. The owner can disable, enable, delete, or reset the password of any account. Deleting a user removes all their saved items and revokes their sessions permanently.</p>
        <p><strong>Session management:</strong> Sign out removes the current session. Revoke All Sessions (owner only) removes every browser and device session including your own. Per-user session revoke removes only that user's sessions. Rate limits are per account: owner has 12 login attempts per 10 minutes; each user email has 5 login attempts per 10 minutes. Disabled accounts cannot log in and existing disabled-account sessions are rejected immediately.</p>
        <p><strong>Desktop status:</strong> Desktop availability comes from authenticated heartbeats. A missing heartbeat means disconnected, not proof of shutdown. Device tokens (android, desktop) can only be issued by the owner. Computer operations and Guardian are not available through cloud chat.</p>
        <p><strong>Troubleshooting:</strong> Owner locked out — wait ten minutes, verify NOVA_OWNER_EMAIL in Vercel matches the email you type, check NOVA_OWNER_PASSWORD_HASH starts with scrypt$. User locked out — owner can reset their password or disable and re-enable the account. Cloud unavailable — check NOVA_ENABLED flag, database migration 009, and provider quota. Rate limit hit — wait ten minutes (owner) or the UTC day rolls over (chat cap).</p>
      </div>
    </details>
  </section>;
}
