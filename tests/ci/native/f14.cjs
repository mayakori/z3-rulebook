"use strict";
// Execute only from the verified, inactive desktop, with separate app profiles.
const { base, children, wait, alive, fixture, post, fmt } = require("./native.cjs");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const env = require("./environment.cjs")(process.env, path.join(base,"data"));
for (const key of Object.keys(env)) {
  if (/^(localappdata|webview2_.*|RULEGRAPH_CLI_LAUNCH|RULEGRAPH_RESTORE_TICKET)$/i.test(key)) delete env[key];
}
env.LOCALAPPDATA = fs.mkdtempSync(path.join(base,"f14-local-"));
const dir = path.join(env.LOCALAPPDATA,"GameRules","control-v2");
const apps = [];
function cli(cmd, args = {}, target, expected = 0, id = randomUUID()) {
  const q = {v:2, command:cmd, args, requestId:id};
  if (target) {
    q.sessionId=target.sessionId;
    if (!["app.state","request.get"].includes(cmd)) {
      const current=cli("app.state",{},target);
      q.project=current.result.project;
      q.ifRevision=current.revision;
    }
  }
  return send(q,expected);
}
function send(q, expected=0) {
  const c = spawnSync(path.join(base,"gamerules.exe"),["call","--stdin"],{
    input:JSON.stringify(q)+"\n",env,windowsHide:true,encoding:"utf8",timeout:60000
  });
  const r=JSON.parse(c.stdout || "{}");
  assert.equal(c.status,expected,q.command+" "+JSON.stringify(r.error||r.result?.error||c.error||{}));
  assert.equal(r.exitCode,expected);
  if(q.sessionId)assert.equal(r.sessionId,q.sessionId);
  return r;
}
async function start(folder) {
  env.WEBVIEW2_USER_DATA_FOLDER=fs.mkdtempSync(path.join(base,"f14-wv-"));
  const requestId=randomUUID();
  const r=cli("session.open",{mode:"prod",folder},null,0,requestId);
  assert.ok(r.result.project);
  const meta=JSON.parse(fs.readFileSync(path.join(dir,r.sessionId+".json"),"utf8"));
  const pid=meta.pid;
  const main=await wait("F14 window",()=>children(pid).find(w=>w.visible&&w.title.includes("Z3 Rulebook")),8000);
  global.checkDesktop("Tauri",main.h,pid,{hwnd:fmt(main.h)});
  apps.push({pid,main});
  for(const child of children(pid,main.h,true).filter(w=>/Chrome|WebView/i.test(w.cls)))
    global.checkDesktop("WebView2 child",child.h,pid);
  assert.equal(cli("startup.get",{targetRequestId:requestId}).sessionId,r.sessionId);
  return r;
}
async function run(row){
  const help = (...args) => {
    const proc = spawnSync(path.join(base,"gamerules.exe"), args, {
      env, windowsHide:true, encoding:"utf8", timeout:15000,
    });
    assert.equal(proc.status, 0);
    return JSON.parse(proc.stdout);
  };
  const index = help("--help");
  assert.equal(index.dataGuide.command, "gamerules help data --json");
  const guide = help("help","data","--json");
  const expected = fs.readFileSync(path.resolve(__dirname,"../../../docs/ai-data-guide.md"), "utf8");
  assert.ok(guide.markdown.replace(/\r\n/g,"\n") === expected.replace(/\r\n/g,"\n"),
    "CLI guide must match the source");
  const folder=fixture("F14-"+randomUUID());
  // Exercise a real change from 10 kW to 5 kW even after a CLI demo.
  const baseline=path.resolve(__dirname,"../../fixtures/power-cap");
  fs.copyFileSync(path.join(baseline,"original.md"),path.join(folder,"명제/출력 상한.md"));
  fs.copyFileSync(path.join(baseline,"verification.json"),path.join(folder,".gamerules/verification.json"));
  const a=await start(folder),b=await start(folder);
  assert.notEqual(a.sessionId,b.sessionId);
  for (const app of [a,b]) assert.equal(cli("app.zoomSet",{percent:200},app).result.appZoom,200);
  row.sessions=2;
  const b0=cli("app.state",{},b).result;
  assert.equal(cli("settings.open",{},a).result.dialogOpen,true);
  const settings = await wait("F14 settings",()=>children(apps[0].pid).find(w=>w.visible&&w.title.startsWith("설정 — ")));
  global.checkDesktop("settings",settings.h,apps[0].pid);
  assert.ok(cli("app.state",{},a).result.windows.includes("settings"));
  assert.equal(cli("settings.open",{},a).result.dialogOpen,true);
  assert.equal(children(apps[0].pid).filter(w=>w.title.startsWith("설정 — ")).length,1);
  assert.equal(cli("dialog.close",{dialog:"settings"},a).result.dialogOpen,false);
  await wait("F14 settings closed",()=>!children(apps[0].pid).some(w=>fmt(w.h)===fmt(settings.h)));
  assert.ok(!cli("app.state",{},a).result.windows.includes("settings"));
  const state=cli("node.show",{ids:["o","t"]},a);
  assert.deepEqual(state.result.placed,["o","t"]);
  const selection=cli("selection.set",{ids:["o","t"],claims:["c"]},a);
  assert.deepEqual(selection.result.selected,["o","t"]);
  const sheet=cli("sheet.get",{sheetId:"main"},a).result;
  assert.deepEqual(sheet.selected,["o","t"]);
  assert.deepEqual(sheet.marks,["c"]);
  assert.equal(sheet.representative,"t");
  const single=cli("selection.set",{id:"t"},a);
  assert.deepEqual(single.result.selected,["t"]);
  const q={v:2,requestId:randomUUID(),sessionId:a.sessionId,project:a.result.project,
    ifRevision:single.revision,command:"document.open",args:{documentId:"c",line:15}};
  const opened=send(q);
  assert.equal(opened.result.focused,true);
  assert.equal(opened.result.highlighted,true);
  assert.equal(opened.result.line,15);
  assert.deepEqual(send(q),opened);
  assert.deepEqual(cli("request.get",{targetRequestId:q.requestId},a).result.response,opened);
  const reader=await wait("F14 reader",()=>children(apps[0].pid).find(w=>w.title.includes("출력 상한")));
  global.checkDesktop("reader",reader.h,apps[0].pid);
  row.readers=cli("app.state",{},a).result.windows.filter(x=>x.startsWith("reader-")).length;
  row.line=opened.result.line;
  const old=cli("data.get",{id:"supply"},a).result.documentVersion;
  const saved=cli("change.apply",{operations:[{op:"update",id:"supply",documentVersion:old,
    appendParagraph:"F14 native test"}]},a);
  row.batch=saved.result.batchCount;
  row.documents=saved.result.documentCount;
  await wait("F14 shared note",()=>cli("document.read",{documentId:"supply"},b).result.documents[0].content.includes("F14 native test"),7000);
  const b1=cli("app.state",{},b).result;
  row.unchanged=JSON.stringify([b0.placed,b0.selected,b0.windows])===JSON.stringify([b1.placed,b1.selected,b1.windows]);
  assert.ok(row.unchanged);
  const prior=cli("verification.get",{},a).result;
  assert.equal(prior.state,"complete");
  assert.match(prior.issues[0].message,/10 kW 초과/);
  cli("change.restore",{changeId:saved.result.changeId},a);
  row.restored=cli("data.get",{id:"supply"},a).result.documentVersion===old;
  assert.ok(row.restored);
  assert.equal(row.readers,1);
  const claim=cli("data.get",{id:"c"},a).result;
  const runId=randomUUID();
  const edited=cli("change.apply",{runId,operations:[
    {op:"update",id:"c",documentVersion:claim.documentVersion,set:{
      "명제":"같은 수의 설비를 가동할 때 증기터빈의 총출력은 석유 발전기의 총출력보다 대당 최대 5 kW까지 높을 수 있다.",
      "라벨":"대당 +5 kW 이내"
    }},
    {op:"update",id:"supply",documentVersion:old,appendParagraph:"대당 5 kW까지 허용한다."}
  ]},a);
  row.edited=edited.result.documentCount;
  assert.equal(cli("verification.get",{},b).result.state,"pending");
  const exported=cli("model.export",{scope:"all"},a).result;
  const repo=path.resolve(__dirname,"../../..");
  const solver=spawnSync(path.join(repo,".venv/Scripts/python.exe"),
    [path.join(repo,"docs/examples/verify_z3.py"),"--stdin"],
    {env,windowsHide:true,timeout:20000,input:JSON.stringify({...exported,runId}),encoding:"utf8"});
  assert.equal(solver.status,1,solver.stderr?.slice(0,240));
  const report=JSON.parse(solver.stdout);
  assert.equal(report.queries["all/counterexample/c"].result,"sat");
  assert.equal(report.runId,runId);
  cli("verification.publish",{runId,report},a);
  const observed=cli("verification.get",{},b).result;
  assert.equal(observed.state,"complete");
  assert.equal(observed.runId,runId);
  assert.match(observed.issues[0].message,/5 kW 초과/);
  assert.match(observed.issues[0].evidence,/125 kW/);
  row.violation=observed.issues[0].targets[0];
  cli("change.restore",{changeId:edited.result.changeId,runId:randomUUID()},a);
  assert.equal(cli("verification.get",{},b).result.state,"pending");
  assert.equal(cli("data.get",{id:"c"},b).result.documentVersion,claim.documentVersion);
}
(async()=>{
  const row={case:"WIN.F14.CLI",attempt:1,status:"FAIL"};
  try {
    await run(row);
    row.status="PASS";
  } catch(e) {
    row.failure=e.message.slice(0,300);
    console.log(e.stack?.slice(0,600));
    process.exitCode=1;
  } finally {
    for(const {pid,main} of apps){
      if(alive(pid)){
        global.checkDesktop("Tauri",main.h,pid);
        post(main.h,0x10,0,0);
      }
    }
    await wait("F14 app exit",()=>apps.every(a=>!alive(a.pid)),10000);
    row.remaining=apps.filter(a=>alive(a.pid)).length;
    const commit=spawnSync("git",["rev-parse","HEAD"],{cwd:path.join(base,"A"),windowsHide:true,encoding:"utf8"}).stdout.trim();
    fs.writeFileSync(path.join(global.runFolder,"observations.json"),JSON.stringify({checks:[row],status:row.status,commit}));
  }
})();
