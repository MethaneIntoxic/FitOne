import { expect, test } from "@playwright/test";

declare const KEYS: Record<string, string>;
declare const entityStoreReady: Promise<void>;
declare function writeEntityRecord(key: string, value: unknown[]): Promise<boolean>;
declare function loadEntityRecords(): Promise<Array<{key:string,value:unknown[]}>>;
declare function today(): string;

test.use({ viewport: { width:390,height:844 }, serviceWorkers:"block" });
test.beforeEach(async ({page}) => {
  await page.addInitScript(() => {
    localStorage.setItem("ft_onboarding_complete","1");
    localStorage.setItem("ft_onboarding_done","1");
  });
  await page.goto("/");
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready","1");
  await page.evaluate(() => entityStoreReady);
});

test("editing food never redirects numeric typing and saves the exact typed ID", async ({page}) => {
  await page.evaluate(async () => {
    await writeEntityRecord(KEYS.food, [
      {id:0,name:"Other",date:today(),calories:100,timestamp:1},
      {id:"0",name:"Yogurt and berries",date:today(),calories:420,timestamp:2}
    ]);
  });
  await page.reload();
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready","1");
  await page.getByRole("tab",{name:"Log", exact:true}).click();
  await page.locator('[data-subtab="log-food"]').click();
  await page.locator("#recentFood .list-item").filter({hasText:"Yogurt and berries"}).getByRole("button",{name:"Edit",exact:true}).click();
  await expect(page.locator("#foodName")).toBeFocused();
  const calories=page.locator("#foodCalories");
  await calories.focus();
  // This crosses the original 300 ms timeout; type through the keyboard, not a locator fill.
  await page.waitForTimeout(450);
  await expect(calories).toBeFocused();
  await calories.fill("");
  await page.keyboard.type("141");
  await expect(page.locator("#foodName")).toHaveValue("Yogurt and berries");
  await page.getByRole("button",{name:"Update Food"}).click();
  await expect.poll(() => page.evaluate(async () => (await loadEntityRecords()).find(x=>x.key===KEYS.food)?.value)).toEqual(expect.arrayContaining([
    expect.objectContaining({id:0,name:"Other",calories:100}),
    expect.objectContaining({id:"0",name:"Yogurt and berries",calories:141})
  ]));
  await page.locator("#foodCalories").focus();
  await page.waitForTimeout(450);
  await expect(page.locator("#foodCalories")).toBeFocused();
});

test("main Log navigation leaves unfinished workout alone until explicitly resumed", async ({page}) => {
  await page.getByRole("tab",{name:"Log",exact:true}).click();
  await page.locator('[data-subtab="log-body"]').click();
  await page.locator('[data-subtab="log-workout"]').click();
  await page.locator("#workoutName").fill("Draft for navigation");
  await page.getByRole("button",{name:"Add exercise",exact:true}).click();
  await page.getByRole("textbox",{name:"Filter exercises"}).fill("Barbell Bench Press");
  await page.getByRole("button",{name:"Use",exact:true}).first().click();
  await page.locator("#exwt_1").fill("52.5");
  await page.locator("#exreps_1").fill("8");
  await page.getByRole("button",{name:"Back to Log"}).click();
  await expect(page.locator("#log-body")).toBeVisible();
  await page.getByRole("tab",{name:"Today",exact:true}).click();
  await page.getByRole("button",{name:"Resume workout",exact:true}).click();
  await page.getByRole("button",{name:"Back to Today"}).click();
  await page.getByRole("tab",{name:"Log",exact:true}).click();
  await expect(page.locator("#log-food")).toBeVisible();
  await expect(page.locator("#panel-log > .sub-tabs")).toBeVisible();
  await expect(page.locator(".tab-bar")).toBeVisible();
  await page.locator('[data-subtab="log-body"]').click();
  await expect(page.locator("#log-body")).toBeVisible();
  await page.getByRole("tab",{name:"Today",exact:true}).click();
  await page.getByRole("button",{name:"Resume workout",exact:true}).click();
  await expect(page.locator("#workoutName")).toHaveValue("Draft for navigation");
  await expect(page.locator("#exwt_1")).toHaveValue("52.5");
  await expect(page.locator("#exreps_1")).toHaveValue("8");
});

test("shared destructive dialogs have readable title and Cancel in both themes", async ({page}) => {
  await page.evaluate(async () => {
    await writeEntityRecord(KEYS.food,[{id:"meal",name:"Sample meal",date:today(),calories:200,timestamp:1}]);
  });
  await page.reload();
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready","1");
  await page.setViewportSize({width:320,height:568});
  await page.evaluate(()=>document.documentElement.style.fontSize="200%");
  for(const theme of ["light","dark"]){
    await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
    await page.getByRole("tab",{name:"Log",exact:true}).click();
    await page.locator('[data-subtab="log-food"]').click();
    for (const target of ["food","all"]){
      if(target==="food") await page.locator("#recentFood .list-item").filter({hasText:"Sample meal"}).getByRole("button",{name:"Delete",exact:true}).click();
      else {
        await page.getByRole("tab",{name:"Profile",exact:true}).click();
        await page.locator("#openDataStudioBtn").click();
        await page.locator("#deleteAllDataBtn").click();
      }
      const cancel=page.locator("#confirmCancel");
      await expect(cancel).toBeFocused();
      const values=await page.locator(".confirm-modal").evaluate(modal=>{
        const lum=(rgb:string)=>{
          const [r,g,b]=rgb.match(/\d+(?:\.\d+)?/g)!.slice(0,3).map(n=>+n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);
          return .2126*r+.7152*g+.0722*b;
        };
        const bg=lum(getComputedStyle(modal).backgroundColor);
        return ["#confirmTitle","#confirmMessage","#confirmCancel"].map(selector=>{
          const fg=lum(getComputedStyle(modal.querySelector(selector)!).color);
          return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);
        });
      });
      expect(values.every(r=>r>=4.5)).toBe(true);
      await cancel.press("Escape");
      await expect(cancel).toHaveCount(0);
    }
  }
});
