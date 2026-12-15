import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
declare const _entityStoreCache: Record<string,any[]>;
declare const HevyCsv: {isHevy(row:unknown):boolean};
declare const KEYS: Record<string,string>;
declare const WORKOUT_PENDING_KEY: string;
declare const entityStoreReady: Promise<void>;
declare const entityFallback: { getItem(k:string):string|null; setItem(k:string,v:string):void; removeItem(k:string):void };
declare function loadEntityRecords(): Promise<{key:string,value:unknown}[]>;
declare function writeEntityRecord(key:string,value:unknown):Promise<boolean>;
declare function applySyncPayload(payload:unknown,mode:string):Promise<unknown>;
declare function createPeerSyncCode():Promise<string>;
declare function performSyncNow():Promise<unknown>;
declare function decodeSyncPayload(code:string):{entities:Record<string,unknown>};

const fixture = readFileSync("tests/fixtures/hevy-public-example.csv");
const native = {id:0,name:"Native session",date:"2025-01-01",exercises:[]};
const food = {id:0,name:"Local meal",date:"2025-01-01",calories:250,timestamp:1};
const incoming = {entities:{
  workouts:[{...native,id:"0",name:"Peer session"}],
  food:[{...food,id:"0",calories:333,timestamp:2}],
  strengthSets:[{id:"peer-linked",workout_id:"0",reps:5,weight_kg:30}],
  protocols:[{id:"0",name:"Peer routine",exercises:[]}],
}};
test.use({viewport:{width:390,height:844},serviceWorkers:"allow"});
async function ready(page:Page) {
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready","1");
  await page.evaluate(()=>entityStoreReady);
}
async function open(page:Page) {
  await page.addInitScript(()=>["ft_onboarding_done","ft_onboarding_complete"].forEach(k=>localStorage.setItem(k,"1")));
  await page.goto("/");
  await ready(page);
  await page.waitForFunction(()=>navigator.serviceWorker.controller?.state==="activated",{},{timeout:45000});
  await page.evaluate(async ({native,food})=>{
    await writeEntityRecord(KEYS.workouts,[native]); await writeEntityRecord(KEYS.food,[food]);
    await writeEntityRecord(KEYS.strengthSets,[{id:"native-linked",workout_id:0,reps:7,weight_kg:25}]);
    await writeEntityRecord(KEYS.protocols,[{id:0,name:"Native routine",exercises:[]}]);
  },{native,food});
  await page.reload();await ready(page);
}
function records(page:Page) {
  return page.evaluate(async()=>Object.fromEntries((await loadEntityRecords()).filter(row=>
    [KEYS.food,KEYS.workouts,KEYS.strengthSets,KEYS.cardios,KEYS.body,KEYS.protocols,KEYS.water,KEYS.dayPlans].includes(row.key)).map(row=>[row.key,row.value])));
}
async function profile(page:Page) {
  await page.getByRole("tab",{name:"Profile",exact:true}).press("Enter");
  await expect(page.locator("#peerSyncCodeInput")).toBeVisible();
}
test("pending workout, invalid payload and lock failure refuse peer Merge without changing any records",async({page})=>{
  await open(page);const before=await records(page);
  const pending=JSON.stringify({entry:{...native,id:"pending"},sets:[],cardio:null});
  await page.evaluate(pending=>entityFallback.setItem(WORKOUT_PENDING_KEY,pending),pending);
  await profile(page);await page.locator("#peerSyncCodeInput").fill(JSON.stringify(incoming));
  await page.locator("#applyPeerSyncCodeBtn").press("Enter");
  await expect(page.locator(".toast").filter({hasText:"Could not apply sync code"})).toContainText("Finish saving the pending workout");
  expect(await records(page)).toEqual(before);
  expect(await page.evaluate(()=>entityFallback.getItem(WORKOUT_PENDING_KEY))).toBe(pending);
  await page.evaluate(()=>entityFallback.removeItem(WORKOUT_PENDING_KEY));
  const invalid=await page.evaluate(payload=>applySyncPayload({...payload,entities:{...payload.entities,protocols:{bad:true}}},"merge").then(()=>"",e=>e.message),incoming);
  expect(invalid).toContain("Invalid sync dataset");expect(await records(page)).toEqual(before);
  const refused=await page.evaluate(async payload=>{
    const request=navigator.locks.request.bind(navigator.locks);
    navigator.locks.request=(()=>Promise.reject(new Error("synthetic lock failure"))) as typeof navigator.locks.request;
    try{return await applySyncPayload(payload,"merge").then(()=>"",e=>e.message);}
    finally{navigator.locks.request=request;}
  },incoming);
  expect(refused).toContain("synthetic lock failure");expect(await records(page)).toEqual(before);
});
for(const mode of ["merge","replace"]) test(mode+" abort is all-or-nothing; native retry preserves exact typed references",async({page})=>{
  await open(page); const before=await records(page);
  const aborted=await page.evaluate(async({incoming,mode})=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,...args) {
      const req=put.call(this,value,...args);
      if(value?.key===KEYS.food)req.addEventListener("success",()=>this.transaction.abort(),{once:true});
      return req;
    };
    try{return await applySyncPayload(incoming,mode).then(()=>"",e=>e.message);}
    finally{IDBObjectStore.prototype.put=put;}
  },{incoming,mode});
  expect(aborted).toMatch(/abort/i);expect(await records(page)).toEqual(before);
  await page.evaluate(({incoming,mode})=>applySyncPayload(incoming,mode),{incoming,mode});
  const after=await records(page);
  expect(after.ft_workouts).toEqual(mode==="merge"?[native,...incoming.entities.workouts]:incoming.entities.workouts);
  expect(after.ft_food).toEqual(mode==="merge"?[food,...incoming.entities.food]:incoming.entities.food);
  expect(after.ft_strength_sets).toEqual(mode==="merge"?[...(before.ft_strength_sets as unknown[]),...incoming.entities.strengthSets]:incoming.entities.strengthSets);
  expect(after.ft_protocols).toEqual(mode==="merge"?[...(before.ft_protocols as unknown[]),...incoming.entities.protocols]:incoming.entities.protocols);
  await page.reload();await ready(page);expect(await records(page)).toEqual(after);
  const generated=await page.evaluate(async()=>decodeSyncPayload(await createPeerSyncCode()).entities);
  expect(generated.workouts).toEqual(after.ft_workouts);expect(generated.food).toEqual(after.ft_food);
});
test("Hevy sender refuses even from stale cache; incoming and Replace leave all rows intact",async({page,context})=>{
  await open(page);await profile(page);await page.locator("#openDataStudioBtn").press("Enter");
  await page.locator("#hevyImportFile").setInputFiles({name:"fixture.csv",mimeType:"text/csv",buffer:fixture});
  await page.locator("#hevyImportZone").fill("UTC");await page.locator("#hevyImportPreview").press("Enter");
  await expect(page.locator("#hevyImportConfirm")).toBeEnabled();
  await page.locator("#hevyImportConfirm").press("Enter");
  await expect(page.locator("#hevyImportSummary")).toContainText("Imported 1 workouts");
  const saved=await records(page);
  const stale=await context.newPage();await stale.goto("/");await ready(stale);
  await stale.evaluate(()=>{_entityStoreCache[KEYS.workouts] = _entityStoreCache[KEYS.workouts].filter(w => !HevyCsv.isHevy(w));});
  await profile(stale);await stale.locator("#peerSyncCodeInput").fill("old native code");
  await stale.locator("#createPeerSyncCodeBtn").press("Enter");
  await expect(stale.locator(".toast").filter({hasText:"Workouts JSON"})).toBeVisible();
  await expect(stale.locator("#peerSyncCodeInput")).toHaveValue("");
  expect(await stale.evaluate(()=>performSyncNow().then(()=>"",e=>e.message))).toContain("Workouts JSON");
  const blocked=await stale.evaluate(payload=>applySyncPayload(payload,"replace").then(()=>"",e=>e.message),incoming);
  expect(blocked).toContain("Sync Replace would erase Hevy history");
  const hevy=(saved.ft_workouts as any[]).find(row=>row.importSource);
  const rejected=await stale.evaluate(hevy=>applySyncPayload({entities:{workouts:[hevy],food:[{id:"unexpected"}]}},"merge").then(()=>"",e=>e.message),hevy);
  expect(rejected).toContain("Workouts JSON");expect(await records(page)).toEqual(saved);
  await stale.close();
});
