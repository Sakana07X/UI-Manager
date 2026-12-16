import { fileURLToPath } from "node:url";
import { relative, join } from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

// These values come from the v35 design contract, not from the assets under test.
const base = new URL("../../registry/core/shared/", import.meta.url);
const slots = [
  "bg-canvas", "bg-surface", "bg-elevated", "bg-subtle",
  "text-primary", "text-secondary", "text-muted", "text-inverse",
  "border-subtle", "border-default", "border-strong",
  "brand", "brand-hover", "brand-subtle",
  "success", "success-subtle", "warning", "warning-subtle",
  "danger", "danger-subtle", "info", "info-subtle",
];
const packs = {
  lucide: ["lucide-icons", "search"],
  tabler: ["tabler-icons", "search"],
  ph: ["phosphor-icons", "magnifying-glass"],
  heroicons: ["heroicons", "magnifying-glass"],
};

function read(file) {
  return JSON.parse(readFileSync(new URL(file, base), "utf8"));
}

test("the public core contains only upstream icon data, license text and runtime interfaces", () => {
  const files = readdirSync(base,{recursive:true,withFileTypes:true})
    .filter(entry => !entry.isDirectory())
    .map(entry => relative(fileURLToPath(base), join(entry.parentPath,entry.name)).replaceAll("\\","/"));
  assert.deepEqual(files.sort(), [
    "runtime/engine.json",
    ...Object.keys(packs).flatMap(id => ["icons/"+id+".index.json","icons/licenses/"+id+".txt"])
  ].sort());
});

test("runtime metadata declares a dual theme, local fonts and spring durations", () => {
  const engine = read("runtime/engine.json");
  assert.deepEqual(Object.keys(engine).sort(),["colors","motion","schemaVersion","typography","version"]);
  assert.equal(engine.schemaVersion,1);
  assert.equal(engine.version,"0.4.0");
  const {presets} = engine.colors;
  assert.deepEqual(engine.colors,{slots,presets});
  assert.deepEqual(Object.keys(presets),["workbench-slate"]);
  const {modes} = presets["workbench-slate"];
  assert.deepEqual(presets["workbench-slate"],{modes});
  assert.deepEqual(Object.keys(modes).sort(),["dark","light"]);
  for (const entries of Object.values(modes)) {
    assert.deepEqual(Object.keys(entries).sort(),slots.toSorted());
    for (const hex of Object.values(entries)) assert.match(hex,/^#[A-F0-9]{6}$/);
    assert.equal(entries["border-strong"],entries.brand);
  }
  assert.deepEqual(engine.typography.fonts,{sans:"system-ui, sans-serif",mono:"ui-monospace, monospace"});
  for (const scale of Object.values(engine.typography.scales)) {
    assert.ok(scale.bodyPx >= 12 && scale.auxiliaryPx >= 10 && scale.lineHeight >= 1);
  }
  assert.deepEqual(engine.motion.levels,{none:{},subtle:{},expressive:{}});
  for (const [key,durationMs] of Object.entries({sm:140,md:180,lg:240})) {
    assert.deepEqual(engine.motion.scales[key],{variable:"--ui-spring-"+key,durationMs});
  }
});

function checkAliasMap(index) {
  const aliases = new Map();
  for (const [name, entry] of Object.entries(index.icons)) {
    assert.deepEqual(Object.keys(entry).sort(), ["aliases", "d"]);
    assert.match(entry.d, /^[Mm][0-9., AaCcHhLlMmQqSsTtVvZz+-]+$/, "invalid glyph " + name);
    assert.ok(entry.aliases.zh.length && entry.aliases.en.length);

    for (const alias of [...entry.aliases.zh, ...entry.aliases.en]) {
      assert.ok(alias.trim());
      assert.ok(!aliases.has(alias) || aliases.get(alias) === name, "ambiguous alias " + alias);
      aliases.set(alias, name);
    }
  }
  return aliases;
}

function checkProvenance(index, id, sourceId) {
  const upstream = index.provenance.find(item => item.sourceId === sourceId);
  assert.equal(upstream.upstreamRef, index.source.upstreamRef);
  assert.equal(upstream.license, index.source.licenseHint);
  assert.equal(upstream.sourceUrl, index.source.url);
  assert.ok(upstream.modifications.length > 0);
  assert.equal(index.source.licensePath, "registry/core/shared/icons/licenses/" + id + ".txt");
  const notice = readFileSync(new URL("icons/licenses/" + id + ".txt", base));
  assert.equal(createHash("sha256").update(notice).digest("hex"), index.source.licenseSha256);
  assert.match(notice.toString(), /MIT License/);
  assert.match(notice.toString(), /Permission is hereby granted/);
  if (id === "lucide") {
    assert.match(notice.toString(), /ISC License/);
    assert.match(notice.toString(), /Cole Bemis/);
    assert.match(index.icons.search.d, /M3 11a8 8 0 1 0 16 0a8 8 0 1 0-16 0Z$/);
  }
  assert.equal(index.source.licenseHint, id === "lucide" ? "ISC AND MIT" : "MIT");
}

test("four L1 indexes resolve bilingual aliases to real offline paths, independent of demo drawings", () => {
  for (const [id, [sourceId, searchName]] of Object.entries(packs)) {
    const index = read("icons/" + id + ".index.json");
    assert.equal(index.prefix, id);
    assert.equal(index.fallback, "report-missing");
    assert.equal(index.source.sourceId, sourceId);
    assert.equal(index.source.package, "@iconify-json/" + id);
    assert.equal(index.source.level, "L1");
    assert.equal(index.source.verification, "verified");
    assert.equal(Object.keys(index.icons).length, 60);
    assert.equal(index.viewBox, id === "ph" ? "0 0 256 256" : "0 0 24 24");
    assert.equal(index.strokeWidth, { ph: 0, heroicons: 1.5, tabler: 2, lucide: 2 }[id]);

    assert.match(index.source.version, /^\d+\.\d+\.\d+$/);
    assert.equal(index.source.upstreamRef, index.source.package + "@" + index.source.version);
    assert.equal(index.source.tarballUrl, "https://registry.npmjs.org/" + index.source.package
      + "/-/" + id + "-" + index.source.version + ".tgz");
    for (const key of ["integrity", "licenseIntegrity"]) {
      assert.match(index.source[key], /^sha512-[A-Za-z0-9+/]{86}==$/);
    }
    for (const key of ["iconsSha256", "tarballSha256", "licenseSha256"]) {
      assert.match(index.source[key], /^[0-9a-f]{64}$/);
    }
    checkProvenance(index, id, sourceId);
    const aliases = checkAliasMap(index);
    assert.equal(aliases.get("查找"), searchName);
    assert.equal(aliases.get("search"), searchName);

    assert.equal(aliases.has("unknown-ui-manager-icon"), false);
  }
});

test("each bilingual concept resolves to one matching desktop symbol per pack", () => {
  const concepts = [
    "查找:search 新增:add 关闭:close 确认:confirm 返回:back 前进:forward",
    "菜单:menu 编辑:edit 删除:delete 上箭头:arrow-up 下箭头:arrow-down 收起:collapse",
    "下拉:dropdown 设置:settings 首页:home 用户:user 团队:team 复制:copy",
    "粘贴:paste 保存:save 下载:download 上传:upload 分享:share 链接:link",
    "外链:external-link 刷新:refresh 筛选:filter 排序:sort 加锁:lock 解锁:unlock",
    "显示:show 隐藏:hide 提醒:bell 邮件:mail 消息:message 日历:calendar",
    "时钟:clock 文件夹:folder 文件:file 代码:code 终端:terminal 趋势:trend",
    "云:cloud 网格:grid 列表:list 看板:kanban 图层:layers 亮色:light",
    "暗色:dark 星标:star 收藏:favorite 标签:tag 书签:bookmark 信息:info",
    "警告:warning 错误:error 帮助:help 图表:chart 定位:location 图片:image",
  ].join(" ").split(" ");
  const sheet = readFileSync(new URL("../../../apps/desktop/src/assets/public-icons.svg", base), "utf8");
  assert.equal(sheet.match(/<symbol /g).length, 240);
  for (const id of Object.keys(packs)) {
    const index = read("icons/" + id + ".index.json");
    const aliases = checkAliasMap(index);
    const names = new Set();
    for (const pair of concepts) {
      const [zh, en] = pair.split(":");
      const name = aliases.get(zh);
      assert.ok(name && name === aliases.get(en), id + " " + pair);
      names.add(name);
      const icon = index.icons[name];
      const terms = [...icon.aliases.zh, ...icon.aliases.en].join("|");
      const style = index.strokeWidth
        ? `fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="${index.strokeWidth}"`
        : 'fill="currentColor"';
      const symbol = `<symbol id="${id}:${name}" viewBox="${index.viewBox}" ${style} data-aliases="${terms}">`
        + `<path d="${icon.d}"/></symbol>`;
      assert.ok(sheet.includes(symbol), id + ":" + name);
    }
    assert.equal(names.size, 60);
  }
});

test("missing or non-path glyphs are rejected", () => {
  const index = read("icons/lucide.index.json");

  for (const value of ["", "<circle/>", undefined]) {
    index.icons.search.d = value;
    assert.throws(() => checkAliasMap(index), /invalid glyph search/);
  }
});

test("a legacy demo substitute cannot be silently consumed as upstream", () => {
  const index = read("icons/lucide.index.json");
  assert.deepEqual(index.source.additionalNotices, ["Feather MIT"]);
  index.icons.search.demo = "demo:search";
  assert.throws(() => checkAliasMap(index), assert.AssertionError);
});
