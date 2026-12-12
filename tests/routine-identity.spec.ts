import { expect, test, type Page } from "@playwright/test";

declare const KEYS: Record<string,string>;
declare const entityStoreReady: Promise<void>;
declare function loadEntityRecords(): Promise<Array<{key:string,value:any[]}>>;
declare function writeEntityRecord(key:string, rows:unknown[]): Promise<boolean>;
declare function today(): string;
declare function localDateStr(date:Date):string;
declare function buildBackupSnapshot(reason:string): any;
declare function normalizeExportPayload(): any;

test.use({viewport:{width:390,height:844},serviceWorkers:"block"});
const routines = [
  {id:0,name:"Numeric zero",description:"Numeric routine",exercises:[{name:"Barbell row",sets:3,reps:7,weight:42}]},
  {id:"0",name:"String zero",description:"String routine",exercises:[{name:"Lat pulldown",sets:2,reps:9,weight:36}]},
  {id:7,name:"Positive ID",exercises:[{name:"Squat",sets:2,reps:4,weight:50}]},
  {id:'quote" & <id>',name:"Escaped ID",exercises:[{name:"Bench",sets:1,reps:5,weight:20}]},
];
async function ready(page:Page) {
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready","1");
  await page.evaluate(()=>entityStoreReady);
}
const rows=(page:Page,alias:string)=>page.evaluate(async alias=>(await loadEntityRecords()).find(r=>r.key===KEYS[alias])?.value||[],alias);
async function studio(page:Page) {
  await page.getByRole("tab",{name:"Profile",exact:true}).click();
  await page.locator("#openDataStudioBtn").click();
}
async function importFile(page:Page,entity:string,name:string,data:string) {
  await page.getByLabel("Dataset").selectOption(entity);
  await page.locator("#importFile").setInputFiles({name,mimeType:name.endsWith(".csv")?"text/csv":"application/json",buffer:Buffer.from(data)});
}
async function start(page:Page) {
  await page.addInitScript(()=>{
    localStorage.setItem("ft_onboarding_complete","1");
    localStorage.setItem("ft_onboarding_done","1");
  });
  await page.goto("/");
  await ready(page);
  await studio(page);
  await importFile(page,"protocols","routine.json",JSON.stringify({entities:{protocols:routines}}));
  await expect(page.locator("#importSummary")).toContainText("4 records to write");
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Imported 4");
  await page.reload();
  await ready(page);
}
async function library(page:Page) {
  await page.getByRole("tab",{name:"Today",exact:true}).click();
  await page.locator("#viewAllRoutines").click();
  await expect(page.locator("#library-list")).toBeVisible();
}
async function ownRoutine(page:Page,name:string) {
  await library(page);
  await page.locator(".routine-card").filter({hasText:name}).click();
  await expect(page.locator(".routine-detail-name")).toHaveText(name);
}
async function finish(page:Page, action:string) {
  await page.locator("#saveWorkoutBtn").click();
  await expect(page.locator("#postWorkoutOverlay")).toBeVisible({timeout:10000});
  await page.locator("#pwDoneBtn").click();
  // The PR celebration uses its own overlay.
  if(await page.locator("#prModalOverlay").isVisible())await page.locator("#prModalDone").click();
  await expect(page.locator("#routineChangeOverlay")).toBeVisible();
  await page.locator(action).click();
  await expect(page.locator("#routineChangeOverlay")).toHaveCount(0);
  if(await page.locator("#cooldownOverlay").isVisible())await page.locator("#cooldownCloseBtn").click();
}

test("typed routine IDs survive import, library, Delete/Undo, schedule, workout update and variant",async({page})=>{
  test.setTimeout(120_000);
  await start(page);
  const date=await page.evaluate(()=>today());
  const before=await rows(page,"protocols");
  expect(before.map(r=>r.id)).toEqual([0,"0",7,'quote" & <id>']);
  for(const r of routines) {
    await ownRoutine(page,r.name);
    await expect(page.locator(".routine-detail-ex-item").first()).toContainText(r.exercises[0].name);
    await page.locator("#routineDetailBack").click();
  }
  await page.locator('[data-subtab=protocols-list]').click();
  const numeric=page.locator("#protocolList .card").filter({hasText:"Numeric zero"});
  await numeric.locator("[data-delete-protocol]").click();
  await expect(page.locator("#confirmMessage")).toContainText("Numeric zero");
  await page.locator("#confirmOk").click();
  await expect.poll(async()=> (await rows(page,"protocols")).map(r=>r.id)).toEqual(["0",7,'quote" & <id>']);
  await page.locator(".toast-undo").getByRole("button",{name:"Undo"}).click();
  await expect.poll(()=>rows(page,"protocols")).toEqual(before);
  // Schedule the exact number 0 and generate a typed periodized plan.
  await page.locator('[data-plan-date="'+date+'"]').selectOption({label:"[My] Numeric zero"});
  await expect.poll(async()=> (await rows(page,"dayPlans")).find(r=>r.date===date)?.protocolId).toBe(0);
  await numeric.locator("[data-generate-plan]").click();
  await expect.poll(async()=> (await rows(page,"trainingPlan")).at(-1)?.protocolId).toBe(0);
  await page.getByRole("tab",{name:"Today",exact:true}).click();
  await expect(page.locator("#nextWorkoutContent")).toContainText("Numeric zero");
  await page.getByRole("button",{name:"Start planned workout"}).click();
  await expect(page.locator("#workoutName")).toHaveValue("Numeric zero");
  await page.locator("#exwt_1").fill("45");
  await page.locator("#exreps_1").fill("8");
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem("ft_workout_draft_v1")!).fields.workoutProtocol)).toBe(0);
  await page.locator('[data-action=workoutBack]').click();
  await page.reload();await ready(page);
  await page.getByRole("button",{name:"Resume workout"}).click();
  await expect(page.locator("#exwt_1")).toHaveValue("45");
  await finish(page,"#routineUpdateBaseBtn");
  await expect.poll(async()=> (await rows(page,"protocols")).find(r=>r.id===0)?.exercises[0].weight).toBe(45);
  expect((await rows(page,"protocols")).find(r=>r.id==="0")).toEqual(before.find(r=>r.id==="0"));
  expect((await rows(page,"workouts")).filter(r=>r.name==="Numeric zero")).toEqual([expect.objectContaining({protocolId:0})]);
  await page.locator('[data-action=workoutBack]').click();
  await ownRoutine(page,"String zero");
  await page.getByRole("button",{name:"Start routine",exact:true}).click();
  await page.locator("#exwt_1").fill("38");
  await page.locator("#exreps_1").fill("10");
  await finish(page,"#routineVariantBtn");
  const after=await rows(page,"protocols");
  expect(after.find(r=>r.id==="0")).toEqual(before.find(r=>r.id==="0"));
  expect(after.find(r=>r.baseRoutineId==="0")).toEqual(expect.objectContaining({baseRoutineId:"0", exercises:[expect.objectContaining({weight:38,reps:10})]}));
  expect(after.find(r=>r.id===7)).toEqual(before.find(r=>r.id===7));
  expect(after.find(r=>r.id==='quote" & <id>')).toEqual(before.find(r=>r.id==='quote" & <id>'));
  expect((await rows(page,"workouts")).filter(r=>r.name==="String zero")).toEqual([expect.objectContaining({protocolId:"0"})]);
  expect((await rows(page,"dayPlans")).find(r=>r.date===date)?.protocolId).toBe(0);
  await page.reload();await ready(page);
  expect(await rows(page,"protocols")).toEqual(after);
});

test("ambiguous old workout draft is retained until explicit typed routine choice",async({page})=>{
  await start(page);await ownRoutine(page,"String zero");
  await page.getByRole("button",{name:"Start routine",exact:true}).click();
  await page.locator("#exwt_1").fill("40");await page.locator("#exreps_1").fill("6");
  // Install the old draft shape on the next navigation, before shell scripts
  // run, so a late MutationObserver from the first page cannot rewrite it.
  await page.addInitScript(()=>{
    const raw=localStorage.getItem("ft_workout_draft_v1");
    if (!raw) return;
    const draft=JSON.parse(raw);
    delete draft.routineIdTyped;
    localStorage.setItem("ft_workout_draft_v1",JSON.stringify(draft));
  });
  await page.reload();await ready(page);
  await page.getByRole("tab",{name:"Today",exact:true}).click();
  await page.getByRole("button",{name:"Resume workout"}).click();
  await expect(page.locator("#workoutProtocol")).toHaveValue("?");
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem("ft_workout_draft_v1")!).fields.workoutProtocol)).toBe("0");
  await page.locator("#saveWorkoutBtn").click();
  await expect(page.getByText("Choose the intended routine or None before saving this legacy draft.")).toBeVisible();
  expect(await rows(page,"workouts")).toEqual([]);
  await expect(page.locator("#exwt_1")).toHaveValue("40");
  await page.locator("#workoutProtocol").selectOption({label:"String zero"});
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem("ft_workout_draft_v1")!).routineIdTyped)).toBe(true);
  await finish(page,"#routineUseOnceBtn");
  expect(await rows(page,"workouts")).toEqual([expect.objectContaining({protocolId:"0"})]);
});

test("legacy CSV routine link ambiguity is rejected; typed backup and CSV keep IDs",async({page,browser,baseURL})=>{
  test.setTimeout(120_000);
  await start(page);await studio(page);
  await importFile(page,"workouts","legacy.csv","id,date,name,protocol_id\namb,2026-03-18,Ambiguous,0\n");
  await expect(page.locator("#importSummary")).toContainText("Ambiguous linked routine ID");
  expect(await rows(page,"workouts")).toEqual([]);
  await importFile(page,"workouts","typed.csv","id,date,name,protocol_id,fitone_protocol_id_type\nnum,2026-03-18,Numeric,0,number\nstr,2026-03-18,String,0,string\n");
  await expect(page.locator("#importSummary")).toContainText("2 records to write");
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Imported 2");
  expect((await rows(page,"workouts")).map(r=>r.protocolId)).toEqual([0,"0"]);
  const backup=await page.evaluate(()=>buildBackupSnapshot("routine fixture"));
  expect(backup.entities.protocols.map((r:any)=>r.id)).toEqual([0,"0",7,'quote" & <id>']);
  expect(backup.entities.workouts.map((r:any)=>r.protocol_id)).toEqual([0,"0"]);
  await importFile(page,"protocols","backup.json",JSON.stringify(backup));
  await expect(page.locator("#importSummary")).toContainText("4 duplicate");
  await importFile(page,"workouts","backup.json",JSON.stringify(backup));
  await expect(page.locator("#importSummary")).toContainText("2 duplicate");
  expect((await rows(page,"workouts")).map(r=>r.protocolId)).toEqual([0,"0"]);
  // Reimport an actual downloaded backup into a fresh browser context.
  await page.getByRole("tab",{name:"Profile",exact:true}).click();
  const downloading=page.waitForEvent("download");
  await page.locator("#runBackupNowBtn").click();
  const downloaded=await downloading;
  const bytes=await import("node:fs/promises").then(fs=>downloaded.path().then(path=>fs.readFile(path!)));
  const clean=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:"block"});
  try {
    const other=await clean.newPage();
    await other.addInitScript(()=>{
      localStorage.setItem("ft_onboarding_complete","1");
      localStorage.setItem("ft_onboarding_done","1");
    });
    await other.goto(baseURL!);await ready(other);await studio(other);
    await importFile(other,"protocols","restore.json",bytes.toString());
    await other.locator("#commitImportBtn").click();
    await expect(other.locator("#importSummary")).toContainText("Imported 4");
    await importFile(other,"workouts","restore.json",bytes.toString());
    await other.locator("#commitImportBtn").click();
    await expect(other.locator("#importSummary")).toContainText("Imported 2");
    expect((await rows(other,"protocols")).map(r=>r.id)).toEqual([0,"0",7,'quote" & <id>']);
    expect((await rows(other,"workouts")).map(r=>r.protocolId)).toEqual([0,"0"]);
    await ownRoutine(other,"Numeric zero");
    await expect(other.locator(".routine-detail-ex-item").first()).toContainText("Barbell row");
  } finally {await clean.close();}
});

test("legacy schedule aliases and numeric schedule IDs survive notes and workout linkage",async({page})=>{
  await start(page);
  const dates=await page.evaluate(()=>{const d=new Date(); d.setDate(d.getDate()+1);return [today(),localDateStr(d)]});
  await page.evaluate(async dates=>{
    await writeEntityRecord(KEYS.dayPlans,[{id:0,date:dates[0],routineId:0,notes:"Legacy"},
      {id:"next",date:dates[1],protocolId:"0",notes:"Other schedule"}]);
  },dates);
  await page.reload();await ready(page);await library(page);
  await page.locator('[data-subtab=protocols-list]').click();
  await expect(page.locator('[data-plan-date="'+dates[0]+'"]').locator('option:checked')).toHaveText("[My] Numeric zero");
  await page.locator('[data-plan-note="'+dates[0]+'"]').fill("Updated legacy note");
  await expect.poll(async()=> (await rows(page,"dayPlans")).find(r=>r.id===0)).toEqual(expect.objectContaining({id:0,routineId:0,protocolId:0,notes:"Updated legacy note"}));
  expect((await rows(page,"dayPlans")).find(r=>r.id==="next")).toEqual({id:"next",date:dates[1],protocolId:"0",notes:"Other schedule"});
  await page.getByRole("tab",{name:"Today",exact:true}).click();
  await page.getByRole("button",{name:"Start planned workout"}).click();
  await page.locator("#exwt_1").fill("43");await page.locator("#exreps_1").fill("7");
  await finish(page,"#routineUseOnceBtn");
  expect((await rows(page,"workouts"))[0]).toEqual(expect.objectContaining({dayPlanId:0,protocolId:0,scheduledDate:dates[0]}));
  const backup=await page.evaluate(()=>buildBackupSnapshot("routine fixture"));
  expect(backup.entities.workouts[0]).toEqual(expect.objectContaining({dayPlanId:0,protocol_id:0}));
});
