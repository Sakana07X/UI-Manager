import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../../", import.meta.url);
const registry = new URL("registry/core/shared/", root);
// Existing example and synthetic grid combinations exercise the compiler.
// Neither the example nor the cases below register a design recommendation.
const orders = JSON.parse(readFileSync(new URL("packages/target-vue3/example/.ui-manager.json", root), "utf8"));
orders.views = { html: Object.fromEntries(orders.pages.map(p => [p.id, p.view.replace(/\.vue$/, ".html")])) };
const recipes = new Map([["example", orders]]);
const shells = new Map([["admin-dashboard", {modes:["default","bare","focused"],breakpoints:{tablet:640,desktop:1024}}]]);
const matrix = {overlays:{"ui-drawer":{mobile:"bottom-sheet"}}};
const viewports = [[375,"mobile"],[639,"mobile"],[640,"tablet"],[768,"tablet"],[1023,"tablet"],[1024,"desktop"],[1280,"desktop"]]
  .map(([width,mode])=>({width,mode}));
const folds = [
  {grid:"12",desktop:[[12]],tablet:[[12]],mobile:[[12]]},
  {grid:"6+6",desktop:[[6,6]],tablet:[[6,6]],mobile:[[12],[12]]},
  {grid:"8+4",desktop:[[8,4]],tablet:[[12],[12]],mobile:[[12],[12]]},
  {grid:"4+4+4",desktop:[[4,4,4]],tablet:[[6,6],[12]],mobile:[[12],[12],[12]]},
  {grid:"4+4+4",tabletGrid:"6+6",mobileGrid:"12",desktop:[[4,4,4]],tablet:[[6,6],[12]],mobile:[[12],[12],[12]]},
  {grid:"6+6",tabletGrid:"12",desktop:[[6,6]],tablet:[[12],[12]],mobile:[[12],[12]]},
  {grid:"4+4+4",mobileGrid:"6+6",desktop:[[4,4,4]],tablet:[[6,6],[12]],mobile:[[6,6],[12]]},
];

test("retired decision, audit and recipe text is absent from the public registry", () => {
  for (const name of ["decisions","audits","recipes","shells"]) {
    const folder=new URL(name+"/",registry);
    if (existsSync(folder)) assert.deepEqual(readdirSync(folder,{recursive:true}).filter(f=>f.endsWith(".json")),[]);
  }
});

function expectedRow(row) {
  const fold = folds.find((sample) =>
    row.grid === sample.grid && row.tabletGrid === sample.tabletGrid && row.mobileGrid === sample.mobileGrid
  );
  assert.ok(fold, "unrecognized row or override: " + row.grid);
  assert.deepEqual(row.blocks.map((b) => b.span), fold.desktop.flat(), "grid span mismatch");
  return fold;
}

function verifyAction(action, page, recipe) {
  const [kind, target] = action.target.split(":");
  if (kind === "overlay") {
    assert.ok(page.overlays.some((o) => o.id === target), "unknown overlay on this page");
    return;
  }
  assert.equal(kind, "route", "invalid action");
  const destination = recipe.pages.find((p) => p.id === target);
  assert.ok(destination, "unknown route");
  for (const [, param] of destination.route.matchAll(/:(\w+)/g)) {
    assert.ok(action.params?.[param], "missing dynamic route parameter");
  }
}

function verifyPage(page, recipe) {
  const rows = page.regions.main;
  const blocks = rows.flatMap((row) => row.blocks);
  const ids = [...blocks, ...page.overlays].map((slot) => slot.id);
  assert.equal(new Set(ids).size, ids.length, "duplicate slot");
  assert.match(page.view, /^src\/views\/[\w-]+\.vue$/);
  assert.match(recipe.views.html[page.id], /^src\/views\/[\w-]+\.html$/);
  for (const overlay of page.overlays) {
    assert.equal(matrix.overlays[overlay.component]?.mobile, "bottom-sheet", "unknown overlay component");
  }
  for (const block of blocks) {
    for (const action of block.interactions ?? []) verifyAction(action, page, recipe);
  }
  for (const row of rows) expectedRow(row);
  return rows.map((row) => row.blocks.map((block) => block.id));
}

function verifyRecipe(recipe) {
  const shell = shells.get(recipe.appShell.blueprint);
  assert.ok(shell, "unknown shell");
  const pageIds = new Set(recipe.pages.map((page) => page.id));
  const routes = new Set(recipe.pages.map((page) => page.route));
  assert.equal(pageIds.size, recipe.pages.length, "duplicate page");
  assert.equal(routes.size, recipe.pages.length, "duplicate route");
  for (const nav of recipe.appShell.navigation) assert.ok(routes.has(nav.route), "orphan navigation");
  for (const page of recipe.pages) {
    assert.ok(shell.modes.includes(page.shellMode), "invalid shell mode");
    if (page.parentPageId) assert.ok(pageIds.has(page.parentPageId), "missing parent");
  }
  for (const transition of recipe.routeTransitions?.overrides ?? []) {
    assert.ok(pageIds.has(transition.from) && pageIds.has(transition.to), "unknown transition endpoint");
  }
  return recipe.pages.map((page) => verifyPage(page, recipe));
}

test("the existing two-page project retains routes, overlay actions and slot order", () => {
  assert.deepEqual(verifyRecipe(orders), [
    [["toolbar"],["orders-count","revenue","pending"],["order-table"]],
    [["summary","timeline"]],
  ]);
  assert.equal(orders.pages[0].regions.main[2].blocks[0].mobileFallback, "card-stack");
  assert.equal(orders.routeTransitions.scrollRestore, true);
  assert.equal(orders.pages[1].parentPageId, orders.pages[0].id);
});

test("mobile, tablet and desktop defaults and overrides produce packed twelve-column lines", () => {
  assert.deepEqual(viewports.map((vp) => vp.width), [375, 639, 640, 768, 1023, 1024, 1280]);
  for (const shell of shells.values()) {
    assert.deepEqual(shell.breakpoints, { tablet: 640, desktop: 1024 });
  }
  for (const { width, mode } of viewports) {
    assert.equal(mode, width < 640 ? "mobile" : width < 1024 ? "tablet" : "desktop");
    for (const fold of folds) verifyPacked(fold, mode);
  }
});

function verifyPacked(fold, mode) {
  assert.equal(fold[mode].flat().length, fold.grid.split("+").length);
  for (const line of fold[mode]) {
    assert.equal(line.reduce((sum, span) => sum + span, 0), 12);
  }
}

test("wrong references and malformed spans are detected independently", () => {
  const mutations = [
    [(r) => { r.appShell.blueprint = "no-such-shell"; }, /unknown shell/],
    [(r) => { r.pages[1].regions.main[0].blocks[0].span = 7; }, /grid span mismatch/],
    [(r) => { r.pages[0].regions.main[1].blocks[0].id = "toolbar"; }, /duplicate slot/],
    [(r) => { r.pages[0].overlays = []; }, /unknown overlay on this page/],
    [(r) => { r.pages[0].regions.main[2].blocks[0].interactions[0].target = "route:unknown"; }, /unknown route/],
    [(r) => { r.pages[1].parentPageId = "unknown"; }, /missing parent/],
  ];
  for (const [mutate, expected] of mutations) {
    const recipe = structuredClone(recipes.get("example"));
    mutate(recipe);
    assert.throws(() => verifyRecipe(recipe), expected);
  }
});

const compiler = new URL("packages/target-vue3/dist/index.js", root);
const required = process.env.UI_MANAGER_REQUIRE_COMPILED === "1";
const skip = required || existsSync(compiler) ? false : "Build target-vue3 to verify the PR-1.3 compiler";

test("the actual Vue compiler matches the matrix at all breakpoints", { skip }, async () => {
  const { rowSpans } = await import(compiler.href);
  assert.equal(typeof rowSpans, "function");
  const pages = [...recipes.values()].flatMap((recipe) => recipe.pages);
  const productionRows = pages.flatMap((page) => page.regions.main);
  const overrides = folds.map(({ grid, tabletGrid, mobileGrid }) => ({
    grid, tabletGrid, mobileGrid, blocks: grid.split("+").map((value, i) => ({ id: "metric-" + i, span: Number(value) })),
  }));
  for (const row of [...productionRows, ...overrides]) {
    const expected = expectedRow(row);
    for (const { width, mode } of viewports) {
      assert.deepEqual(rowSpans(row, width), expected[mode].flat(), row.grid + " at " + width + "px");
    }
  }
});

function attribute(node, name) {
  return node.props?.find((prop) => prop.name === name)?.value?.content;
}

function expectedBlock(row, column) {
  const fold = expectedRow(row);
  const style = [
    "--desk:" + fold.desktop.flat()[column],
    "--tablet:" + fold.tablet.flat()[column],
    "--phone:" + fold.mobile.flat()[column],
  ].join(";");
  const id = row.blocks[column].id;
  return { id, slot: id, style };
}

function verifyCompiledPage(tree, page) {
  const main = tree.children.find((element) => attribute(element, "data-page") === page.id);
  assert.ok(main, page.id + ": missing page");
  const rows = main.children.filter((el) => attribute(el, "class") === "ui-row");
  assert.equal(rows.length, page.regions.main.length);
  rows.forEach((row, i) => {
    const blocks = row.children.filter((el) => el.type === 1);
    const original = page.regions.main[i];
    const compiled = blocks.map((el) => ({
      id: attribute(el, "data-slot"),
      slot: attribute(el.children.find((child) => child.tag === "slot"), "name"),
      style: attribute(el, "style"),
    }));
    assert.deepEqual(compiled, original.blocks.map((_, col) => expectedBlock(original, col)), page.id);
  });
  const overlays = main.children.filter((el) => attribute(el, "data-overlay"));
  assert.deepEqual(overlays.map((el) => attribute(el, "data-overlay")), page.overlays.map((o) => o.id));
  for (const [index, overlay] of overlays.entries()) {
    const ref = page.overlays[index];
    assert.equal(attribute(overlay, "data-mobile"), matrix.overlays[ref.component].mobile);
    assert.equal(attribute(overlay.children.find((el) => el.tag === "slot"), "name"), ref.id);
  }
}

test("Vue SFC output preserves all pages' slot names, DOM order, compiled widths and mobile overlays", { skip }, async () => {
  const { pageLayout } = await import(compiler.href);
  const { parse, compileTemplate } = await import("@vue/compiler-sfc");
  const { parse: parseDOM } = await import("@vue/compiler-dom");
  const pages = [...recipes.values()].flatMap((recipe) => recipe.pages);
  assert.equal(pages.length, 2);
  for (const page of pages) {
    const filename = page.id + ".layout.vue";
    const { descriptor, errors } = parse(pageLayout(page), { filename });
    assert.deepEqual(errors, [], filename);
    const source = descriptor.template.content;
    const compiled = compileTemplate({ filename, id: page.id, source });
    assert.deepEqual(compiled.errors, [], filename);
    verifyCompiledPage(parseDOM(source), page);
  }
});
