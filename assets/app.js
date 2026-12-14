import { migrateConfig } from "./config-migrate.js";
import { preferredZone, networkFields, attachServerNetwork } from "./server-network.js";
import { createNotifications } from "./notifications.js";
import { createCertificates } from "./certificates.js";
import { dnsPrefix, dnsFullName } from "./dns.js";
import { createGtm } from "./gtm.js";
import {
  setParameterTitle,
  deleteParameter,
  moveParameter,
  atPath,
  orderedKeys,
  orderedContent,
} from "./config-edit.js";
import {
  configFields,
  readFields,
  defaultValue,
  parameterInput,
  parameterValue,
} from "./config-form.js";
import {
  escape as e,
  icon,
  button,
  badge,
  field,
  select,
  check,
  empty,
  panel,
  table,
  date,
  bytes,
  toast,
  modal,
  showJson,
  confirm,
} from "./ui.js";

const providers = {
  aliyun: "阿里云",
  tencent: "腾讯云",
  ucloud: "UCloud",
  cloudflare: "Cloudflare",
};
const modes = {
  plain: "明文 JSON",
  xor_base64: "XOR + Base64",
  signed_xor_v2: "Ed25519 签名 + XOR",
};
const statusNames = {
  draft: "草稿",
  publishing: "发布中",
  published: "已发布",
  partial: "部分失败",
  archived: "已归档",
  success: "成功",
  failed: "失败",
};
const defaults = {
  aliyun: "cn-hangzhou",
  tencent: "ap-guangzhou",
  ucloud: "cn-bj2",
};
const pages = {
  overview: ["工作台", "grid", "总览", "所有云资源，一个工作台。"],
  accounts: [
    "云账号",
    "cloud",
    "账号与凭证",
    "统一维护云凭证，各模块按权限使用。",
  ],
  servers: [
    "服务器",
    "server",
    "云服务器",
    "按账号和地域查看实例，管理运行状态。",
  ],
  storage: [
    "对象存储",
    "folder",
    "对象存储",
    "浏览存储桶与文件，管理你的云端内容。",
  ],
  dns: ["云解析", "globe", "云解析 DNS", "管理阿里云域名解析记录。"],
  gtm: [
    "流量调度",
    "activity",
    "GTM 流量调度",
    "管理实例、地址池、地址与健康检查。",
  ],
  cloudflare: [
    "Cloudflare",
    "shield",
    "Cloudflare DNS",
    "管理授权域名与 DNS 记录。",
  ],
  certificates: ["SSL 证书监控", "shield", "SSL 证书监控", "检查网站证书到期时间并发送提醒。"],
  configs: [
    "客户端配置",
    "code",
    "客户端配置",
    "编辑、预览并发布配置到多个云存储目标。",
  ],
  notifications: [
    "消息通知",
    "activity",
    "消息通知",
    "管理通知渠道、云端回调与投递记录。",
  ],
  events: ["操作记录", "activity", "操作记录", "追踪配置发布和资源管理操作。"],
  settings: [
    "设置",
    "settings",
    "设置与备份",
    "管理登录密码，备份数据，导入旧版配置。",
  ],
};
const readActions = new Set([
  "ssl.list",
  "notify.list",
  "boot",
  "overview",
  "regions",
  "server.options",
  "network.catalog",
  "instance.blueprint",
  "instances.count",
  "security.groups",
  "security.rules",
  "instances",
  "buckets",
  "objects",
  "cf.zones",
  "cf.records",
  "dns.list",
  "gtm.list",
  "gtm.detail",
  "gtm.pools",
  "gtm.addresses",
  "gtm.monitors",
  "gtm.catalog",
  "gtm.options",
  "gtm.resource",
  "gtm.references",
  "gtm.history",
]);
let boot = {},
  state = {},
  route = "overview",
  loading = 0,
  configId = 0,
  planId = 0,
  configTab = "editor",
  editorMode = "form",
  resource = {};
const root = document.querySelector("#app");
const dialog = document.querySelector("#dialog");
async function api(action, data = {}, options = {}) {
  if (!options.background) {
    loading++;
    showLoading();
  }
  try {
    const url = new URL("index.php", location.href);
    url.searchParams.set("api", action);
    const init = {
      credentials: "same-origin",
      headers: { "X-CSRF-Token": boot.csrf || "" },
    };
    if (readActions.has(action)) {
      for (const [k, v] of Object.entries(data))
        if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    } else {
      init.method = "POST";
      if (options.file) {
        const form = new FormData();
        for (const [k, v] of Object.entries(data)) form.set(k, String(v));
        form.set("file", options.file);
        init.body = form;
      } else {
        init.headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(data);
      }
    }
    const response = await fetch(url, init);
    if (options.download && response.ok) {
      const blob = await response.blob();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = options.download;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      return true;
    }
    const body = await response.json();
    if (!response.ok) {
      if (response.status === 401 && !["login", "boot"].includes(action)) {
        boot.authenticated = false;
        auth();
      }
      const error = new Error(body.error || "请求失败");
      error.details = body.error_details;
      throw error;
    }
    return body.data;
  } finally {
    if (!options.background) {
      loading--;
      showLoading();
    }
  }
}
function showLoading() {
  let line = document.querySelector(".loading-line");
  if (!line) {
    line = document.createElement("div");
    line.className = "loading-line";
    document.body.append(line);
  }
  line.hidden = !loading;
}
const accountOptions = (filter = () => true) => [
  { value: "", label: "选择云账号" },
  ...(state.accounts || [])
    .filter((a) => a.enabled && filter(a))
    .map((a) => ({
      value: a.id,
      label: `${a.name} · ${providers[a.provider]}`,
    })),
];
const account = (id) => state.accounts.find((a) => Number(a.id) === Number(id));
const currentVersion = () =>
  state.versions.find(
    (v) =>
      v.id === Number(configId) && (!planId || v.plan_id === Number(planId)),
  ) ||
  state.versions.filter((v) => !planId || v.plan_id === Number(planId)).at(-1);
const ctx = () =>
  (resource[route] ??= {
    account: "",
    region: "cn-hangzhou",
    page: 1,
    items: [],
    total: 0,
    prefix: "",
    marker: "",
    history: [],
    next: "",
    bucket: "",
    domain: "",
    zone: "",
    tab: "list",
  });
const gtm = createGtm({ api, ctx, render, queryResources });
const notifications = createNotifications({ api, render });
const certificates = createCertificates({ api, render, pageHead });
const accountLogo = (a) =>
  `<div class="provider-logo ${e(a.provider)}">${e({ aliyun: "阿", tencent: "腾", ucloud: "U", cloudflare: "C" }[a.provider])}</div>`;
function pageHead(actions = "") {
  const p = pages[route];
  return `<div class="page-head"><div><div class="eyebrow">Cloud Desk / ${e(route)}</div><h1>${e(p[2])}</h1><p class="subtitle">${e(p[3])}</p></div><div class="toolbar">${actions}</div></div>`;
}
function normalizeSchema(value, schema) {
  if (schema.type === "object" && value && typeof value === "object") {
    const result = {};
    for (const [key, child] of Object.entries(value))
      Object.defineProperty(result, key, {
        value: normalizeSchema(child, schema.properties?.[key] || {}),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    return result;
  }
  if (schema.type === "array" && Array.isArray(value))
    return value.map((v) => normalizeSchema(v, schema.items || {}));
  return value;
}
async function refresh() {
  state = await api("overview");
  for (const version of state.versions) {
    version.content = normalizeSchema(version.content, version.schema || {});
    version._savedMode = version.mode;
    version._savedSummary = version.summary || "";
  }
  render();
}
function auth() {
  const installed = boot.installed;
  root.innerHTML = `<div class="auth-page"><section class="auth-brand"><div class="brand"><span class="brand-mark">C</span><div>Cloud Desk<small>YOUR CLOUD, CONNECTED</small></div></div><div class="auth-copy"><div class="eyebrow">A CALMER CLOUD WORKSPACE</div><h1>云端事务，<br>在这里井然有序。</h1><p>把账号、服务器、文件和解析放在一起。<br>少一些切换，多一点掌控。</p><div class="auth-lines"><span>${icon("key")} 一次添加凭证，连接所有资源</span><span>${icon("shield")} 数据与密钥，只保存在你的服务器</span><span>${icon("code")} Git 拉取即用，更新无需构建</span></div></div><div class="help">Cloud Desk · 自托管云资源工作台</div></section><section class="auth-side"><form class="auth-form" id="auth-form"><div class="eyebrow">${installed ? "WELCOME BACK" : "LET’S GET STARTED"}</div><h1>${installed ? "登录你的工作台" : "创建管理员账号"}</h1><p class="subtitle">${installed ? "欢迎回来，继续管理你的云资源。" : "完成这一步，就可以开始连接云资源。"}</p>${boot.environment?.missing?.length ? `<div class="notice warn">云功能缺少扩展：${e(boot.environment.missing.join("、"))}。请在宝塔 PHP 设置中启用。</div>` : ""}<div class="dialog-error" role="alert"></div>${field("email", "邮箱", "", "email", 'required autocomplete="username" maxlength="64"')}${field("password", "密码", "", "password", `required autocomplete="${installed ? "current-password" : "new-password"}" ${installed ? "" : 'minlength="12" placeholder="至少 12 位"'}`)}${!installed ? field("password_confirmation", "确认密码", "", "password", 'required minlength="12" autocomplete="new-password"') : ""}${installed ? check("remember", "记住登录（7 天）") : ""}<button class="button primary" type="submit">${installed ? "登录工作台" : "创建账号并开始"} ${icon("arrow")}</button><p class="auth-foot">无需数据库 · 不依赖第三方登录</p></form></section></div>`;
  document.querySelector("#auth-form").onsubmit = async (event) => {
    event.preventDefault();
    const form = event.target,
      data = Object.fromEntries(new FormData(form));
    if (!installed && data.password !== data.password_confirmation) {
      form.querySelector(".dialog-error").textContent = "两次密码不一致";
      return;
    }
    event.submitter.disabled = true;
    try {
      await api(installed ? "login" : "setup", data);
      boot = await api("boot");
      if (!installed) {
        toast("管理员已创建，请登录");
        auth();
      } else await refresh();
    } catch (error) {
      form.querySelector(".dialog-error").textContent = error.message;
    } finally {
      if (event.submitter) event.submitter.disabled = false;
    }
  };
}
function shell(content) {
  root.innerHTML = `<div class="layout"><aside class="sidebar"><a class="brand" href="#/overview"><span class="brand-mark">C</span><div>Cloud Desk<small>CLOUD WORKSPACE</small></div></a><nav aria-label="主导航">${Object.entries(
    pages,
  )
    .map(
      ([key, p]) =>
        `${["overview", "accounts", "configs", "notifications"].includes(key) ? `<div class="nav-section">${{ overview: "Workspace", accounts: "Cloud services", configs: "Configuration", notifications: "Management" }[key]}</div>` : ""}<a href="#/${key}" class="nav-item ${route === key ? "active" : ""}" ${route === key ? 'aria-current="page"' : ""}>${icon(p[1])}${e(p[0])}</a>`,
    )
    .join(
      "",
    )}</nav><div class="sidebar-footer"><span class="status-dot"></span>独立运行 · v${e(boot.version)}<div style="margin-top:8px">数据保存在本机</div></div></aside><main class="main"><header class="topbar"><div class="breadcrumb">工作空间<span>/ ${e(pages[route][0])}</span></div><div class="top-actions"><a class="button text" href="https://github.com/fastcat920/Cloud-Server" target="_blank" rel="noreferrer">GitHub ${icon("arrow")}</a><div class="user"><div class="avatar">${e((boot.email || "A")[0].toUpperCase())}</div><span>${e(boot.email)}</span></div>${button("退出", "logout", {}, "icon-only", "logout")}</div></header><div class="content">${content}</div></main></div><button type="button" class="back-to-top" data-action="page.top" aria-label="回到顶部" title="回到顶部" hidden>↑</button>`;
  updateBackToTop();
}
function updateBackToTop() {
  const button = document.querySelector(".back-to-top");
  if (button) button.hidden = window.scrollY < 160;
}
window.addEventListener("scroll", updateBackToTop, {passive:true});
const configExpansion = new Map();
function rememberConfigExpansion() {
  const form = document.querySelector("#config-form");
  if (!form) return null;
  const id = form.elements.id.value;
  const groups = new Map([...form.querySelectorAll("details[data-tree-path]")].map(node => [node.dataset.treePath,node.open]));
  configExpansion.set(id, groups);
  return {id, y:window.scrollY};
}
function render() {
  const position = rememberConfigExpansion();
  if (!boot.authenticated) return auth();
  route = location.hash.replace(/^#\//, "").split("?")[0] || "overview";
  if (!pages[route]) route = "overview";
  const views = {
    overview: overviewView,
    accounts: accountsView,
    servers: serversView,
    storage: storageView,
    dns: dnsView,
    gtm: gtmView,
    cloudflare: cfView,
    configs: configsView,
    events: eventsView,
    settings: settingsView,
    notifications: notifications.view,
    certificates: certificates.view,
  };
  shell(views[route]());
  const form = document.querySelector("#config-form");
  if (form) {
    const id = form.elements.id.value, groups = configExpansion.get(id);
    form.querySelectorAll("details[data-tree-path]").forEach(node => {
      const path = node.dataset.treePath;
      node.open = groups?.has(path) ? groups.get(path) : JSON.parse(path).length === 1;
    });
    if (position?.id === id) requestAnimationFrame(() => window.scrollTo({top:position.y,behavior:"instant"}));
  }
  if (route === "gtm") gtm.mount();
}
function stat(label, value, note, name) {
  return `<div class="stat"><div class="stat-label">${e(label)}${icon(name)}</div><div class="stat-value">${e(value)}</div><div class="stat-note">${e(note)}</div></div>`;
}
function eventsRows(events, compact = false) {
  if (!events.length)
    return empty("还没有操作记录", "连接第一个云账号，开始你的工作台。");
  const labels = {
    "account.save": "保存云账号",
    "account.delete": "删除云账号",
    "instance.start": "提交开机",
    "instance.stop": "提交关机",
    "instance.reboot": "提交重启",
    "config.save": "保存配置",
    "config.publish": "发布配置",
    "object.upload": "上传文件",
    "object.delete": "删除文件",
    setup: "创建工作台",
    restore: "恢复备份",
    "import.v1": "导入旧版",
  };
  return compact
    ? `<div class="panel-body">${events
        .slice(0, 5)
        .map(
          (r) =>
            `<div class="event"><div class="event-icon">${icon(r.status === "failed" ? "activity" : "check")}</div><div><strong>${e(labels[r.action] || r.action)}</strong><p>${e(r.resource)}</p></div><time>${e(date(r.time))}</time></div>`,
        )
        .join("")}</div>`
    : table(
        ["操作", "资源", "结果", "时间"],
        events.map((r) => [
          e(labels[r.action] || r.action),
          `<span class="mono">${e(r.resource)}</span>`,
          badge(
            r.status === "failed" ? "失败" : "已记录",
            r.status === "failed" ? "bad" : "good",
          ),
          e(date(r.time)),
        ]),
      );
}
function overviewView() {
  const published = state.versions
    .filter((v) => v.status === "published")
    .at(-1);
  return (
    pageHead(button("连接云账号", "account.edit", {}, "primary", "plus")) +
    `<div class="stats">${stat("已连接账号", state.accounts.length, "统一凭证，按权限访问", "cloud")}${stat("可用发布目标", state.targets.filter((t) => t.enabled).length, "连接你的对象存储空间", "folder")}${stat("当前配置版本", published ? `v${published.version}` : "—", published ? "最近成功发布" : "尚未发布客户端配置", "code")}${stat("最近管理操作", state.events.length, "本地保留最近 1,000 条", "activity")}</div><div class="welcome"><div class="eyebrow">A CONNECTED WORKSPACE</div><h2>让每一项云端事务，都有自己的位置。</h2><p>连接云账号后，就能查看服务器与存储资源。你的访问密钥统一加密保存，解析和配置发布无需重复录入。</p><a href="#/accounts" class="button">管理云账号 ${icon("arrow")}</a></div><div class="dashboard-grid">${panel("最近动态", eventsRows(state.events, true), '<a class="button text" href="#/events">全部记录 →</a>')}${panel(
      "常用入口",
      `<div class="panel-body">${[
        ["servers", "server", "查看云服务器"],
        ["storage", "folder", "浏览云端文件"],
        ["dns", "globe", "管理域名解析"],
        ["configs", "code", "发布客户端配置"],
      ]
        .map(
          ([key, img, label]) =>
            `<a class="quick-link" href="#/${key}">${icon(img)}${e(label)}<span>↗</span></a>`,
        )
        .join("")}</div>`,
    )}</div>`
  );
}
let accountSearch = "";
const accountSearchText = a => [a.name,providers[a.provider],a.site === "international" ? "国际站" : "国内站",a.note || ""].join(" ").toLocaleLowerCase();
function accountsView() {
  return (
    pageHead(button("添加云账号", "account.edit", {}, "primary", "plus")) +
    `<label class="account-search">搜索账号<input id="account-search" type="search" value="${e(accountSearch)}" placeholder="搜索名称、云厂商或完整备注" autocomplete="off"></label>` +
    (!state.accounts.length
      ? panel(
          "已连接账号",
          empty(
            "连接你的第一个云账号",
            "支持阿里云、腾讯云、UCloud 和 Cloudflare。凭证添加一次，各模块直接使用。",
            "account.edit",
            "添加云账号",
          ),
        )
      : `<div class="account-grid">${state.accounts
          .map((a) => {
            const bill = a.billing;
            return `<article class="account-card" data-account-search="${e(accountSearchText(a))}" ${accountSearchText(a).includes(accountSearch.toLocaleLowerCase().trim()) ? "" : "hidden"}><div class="account-top"><div class="account-name">${accountLogo(a)}<div><h3>${e(a.name)}</h3><span class="help">${e(providers[a.provider])} · ${a.site === "international" ? "国际站" : "国内站"}</span></div></div>${badge(a.enabled ? "已启用" : "已停用", a.enabled ? "good" : "")}</div>${a.note?.trim() ? `<button type="button" class="account-note-preview" data-action="account.note" data-id="${a.id}" aria-label="查看完整备注">${e(a.note.split(/\r?\n/).find(line=>line.trim())?.trim() || "")}</button>` : ""}<div class="balance">${bill ? e(new Intl.NumberFormat("zh-CN", { style: "currency", currency: bill.currency }).format(bill.balance)) : "—"}</div><div class="balance-label">${a.provider === "cloudflare" ? "使用 API Token 访问授权域名" : "可用余额 · " + (bill ? date(bill.synced_at) : "尚未查询")}</div>${a.billing_error ? `<div class="notice warn">账单：${e(a.billing_error)}。不影响其他已授权功能。</div>` : ""}<div class="account-meta"><div><label>本月消费</label>${bill ? e(bill.current.toFixed(2)) : "—"}</div><div><label>上月消费</label>${bill ? e(bill.previous.toFixed(2)) : "—"}</div><div><label>配置引用</label>${a.references.length}</div></div><div class="account-actions">${a.provider === "cloudflare" ? button("管理解析", "account.open", { id: a.id, route: "cloudflare" }, "text") : button("查看资源", "account.open", { id: a.id, route: "servers" }, "text")}${a.provider === "cloudflare" ? button("验证", "account.test", { id: a.id }, "text") : button("余额", "account.billing", { id: a.id }, "text")}${a.provider === "tencent" ? button("账单详情", "account.billing.details", { id:a.id }, "text") : ""}${button("编辑", "account.edit", { id: a.id }, "text")}${button("删除", "account.delete", { id: a.id }, "text danger")}</div></article>`;
          })
          .join("")}</div><p id="account-search-empty" class="help" ${state.accounts.some(a=>accountSearchText(a).includes(accountSearch.toLocaleLowerCase().trim())) ? "hidden" : ""}>没有匹配的账号</p>`)
  );
}
function domainChoices(c, cf = false) {
  const rows = [...(c.domainChoices || [])];
  const value = cf ? c.zone : c.domain,
    name = cf ? c.zoneName : c.domain;
  if (value && !rows.some((row) => row.value === value))
    rows.unshift({ value, label: name });
  return rows;
}
async function loadDomainChoices(cf, accountId) {
  const read = (page) =>
    api(cf ? "cf.zones" : "dns.list", {
      account_id: accountId,
      page,
      ...(cf ? {} : { domain: "" }),
    });
  const first = await read(1),
    values = cf ? first.result || [] : first.Domains?.Domain || [];
  const total = cf
    ? first.result_info?.total_count || values.length
    : first.TotalCount || values.length;
  for (let page = 2; (page - 1) * 50 < total; page++) {
    const next = await read(page);
    values.push(...(cf ? next.result || [] : next.Domains?.Domain || []));
  }
  return values.map((row) => ({
    value: cf ? row.id : row.DomainName,
    label: cf ? row.name : row.DomainName,
    plan: row.plan?.name || "",
  }));
}
const supportsServerTools = (id) => ["aliyun", "tencent"].includes(account(id)?.provider);

async function loadServerRegions(c) {
  const accountId = c.account;
  const scan = { accountId, options: [] };
  c.regionScan = scan;
  const current = () => route === "servers" && ctx() === c && c.regionScan === scan && c.account === accountId;
  const update = () => {
    if (!current()) return;
    const field = document.querySelector("#resource-form [name=region]");
    if (!field || field.tagName !== "SELECT") return;
    for (const option of field.options) {
      const row = scan.options.find((region) => region.id === option.value);
      if (row) option.textContent = serverRegionLabel(row);
    }
  };
  try {
    const regions = await api("regions", { account_id: accountId }, { background: true });
    if (!current()) return;
    scan.options = regions;
    render();
    let index = 0;
    await Promise.all(Array.from({ length: Math.min(3, regions.length) }, async () => {
      while (current() && index < regions.length) {
        const row = regions[index++];
        try { row.count = await api("instances.count", { account_id: accountId, region: row.id }, { background: true }); }
        catch { row.count = null; }
        update();
      }
    }));
    if (!current() && c.regionScan === scan) delete c.regionScan;
  } catch {
    if (current()) { scan.error = true; render(); }
  }
}
const serverRegionLabel = (row) => `${row.name} · ${row.count === undefined ? "统计中" : row.count === null ? "未知" : row.count + " 台"}`;

function resourceControls(type, extra = "") {
  const c = ctx(),
    options = accountOptions((a) =>
      type === "cloudflare"
        ? a.provider === "cloudflare"
        : type === "dns" || type === "gtm"
          ? a.provider === "aliyun"
          : a.provider !== "cloudflare",
    );
  const regions = type === "servers" && c.regionScan?.accountId === c.account ? c.regionScan.options : [];
  const regionInput = regions.length
    ? select("region", "地域", [...regions.map((row) => ({ value: row.id, label: serverRegionLabel(row) })), ...(!regions.some((row) => row.id === c.region) ? [{ value: c.region, label: c.region }] : [])], c.region)
    : field("region", "地域", c.region, "text", 'required placeholder="例如 cn-hangzhou"');
  return `<form id="resource-form" class="resource-controls">${select("account_id", "云账号", options, c.account)}${["servers", "storage"].includes(type) ? regionInput : ""}${type === "servers" && account(c.account)?.provider === "ucloud" ? field("project", "UCloud 项目 ID（可选）", c.project || "") : ""}${type === "dns" && domainChoices(c).length ? select("domain", "当前域名", domainChoices(c), c.domain || domainChoices(c)[0].value) : ""}${extra}<button type="submit" class="button primary">${icon("refresh")}查询</button></form>`;
}
function resourceError() {
  return ctx().error
    ? `<div class="notice error" role="alert">${e(ctx().error)}</div>`
    : "";
}
function serversView() {
  const c = ctx();
  if (supportsServerTools(c.account) && c.regionScan?.accountId !== c.account) {
    queueMicrotask(() => {
      if (route === "servers" && ctx() === c && supportsServerTools(c.account) && c.regionScan?.accountId !== c.account) void loadServerRegions(c);
    });
  }
  return (
    pageHead(supportsServerTools(c.account) && c.region
      ? button("安全组", "security.groups", {}, "", "shield") + button("创建服务器", "instance.create", {}, "primary", "plus")
      : "") +
    resourceControls("servers") +
    `<div class="notice">按地域查询授权实例。开关机和重启会改变云端运行状态，提交后请刷新确认结果。</div>` +
    resourceError() +
    (c.regionScan?.error ? '<div class="notice warn">地域列表读取失败，可以手动输入地域后查询。</div>' : "") +
    panel(
      "实例列表",
      table(
        ["服务器", "运行状态", "IP 地址", "配置", "可用区", "到期时间", "自动续费", "操作"],
        c.items.map((r) => [
          `<strong>${e(r.name)}</strong><span class="secondary mono">${e(r.id)}</span>`,
          badge(r.status_label || "未知状态", r.status_kind || ""),
          `<span class="mono">${e(r.ip || "无公网 IP")}</span><span class="secondary mono">${e(r.private_ip || "")}</span>`,
          e(`${r.cpu ?? "—"} 核 / ${r.memory ?? "—"} GB`),
          e(r.zone),
          e(date(r.expires)),
          r.renewal_supported ? (typeof r.auto_renew === "boolean" ? `<button type="button" class="renewal-switch" role="switch" aria-checked="${r.auto_renew}" aria-label="${e(r.name)} 自动续费" data-action="instance.renewal" data-id="${e(r.id)}"><span></span>${r.auto_renew ? "已开启" : "已关闭"}</button>` : `<span title="${e(r.renewal_error || "云端未返回状态，请刷新")}">状态未知</span>`) : e(r.charge_type === "PostPaid" || r.charge_type === "POSTPAID_BY_HOUR" ? "按量计费" : "不适用"),
          `<div class="toolbar">${r.allowed_actions?.includes("start") ? button("开机", "instance.action", { id: r.id, operation: "start" }, "text") : `<button type="button" class="text" disabled title="当前状态不支持开机">开机</button>`}${r.allowed_actions?.includes("stop") ? button("关机", "instance.action", { id: r.id, operation: "stop" }, "text") : `<button type="button" class="text" disabled title="当前状态不支持关机">关机</button>`}${r.allowed_actions?.includes("reboot") ? button("重启", "instance.action", { id: r.id, operation: "reboot" }, "text") : `<button type="button" class="text" disabled title="当前状态不支持重启">重启</button>`}${r.renewal_supported ? button("续费", "instance.renew", {id:r.id}, "text") + button("退订退款", "instance.refund", {id:r.id}, "text danger") : ""}${supportsServerTools(c.account) ? button("新建同款", "instance.same", { id:r.id }, "text") : ""}${supportsServerTools(c.account) ? button("重装系统", "instance.reinstall", { id: r.id }, "text danger") : ""}</div>`,
        ]),
      ),
      badge(`${c.total || 0} 台`),
    ) +
    pagination(c.total, 20, c.page)
  );
}
function pagination(total, size, page) {
  if (!total || total <= size) return "";
  return `<div class="pagination">共 ${total} 项 · 第 ${page} 页 ${page > 1 ? button("上一页", "page", { page: page - 1 }) : ""}${page * size < total ? button("下一页", "page", { page: page + 1 }) : ""}</div>`;
}
function storageView() {
  const c = ctx();
  const buckets = c.buckets || [];
  return (
    pageHead(
      c.bucket
        ? button("上传文件", "object.upload", {}, "primary", "plus")
        : "",
    ) +
    resourceControls(
      "storage",
      field("bucket", "Bucket（可直接输入）", c.bucket),
    ) +
    resourceError() +
    (!c.bucket
      ? panel(
          "存储桶",
          table(
            ["名称", "地域", "创建时间", "操作"],
            buckets.map((b) => [
              `<span class="file-name">${icon("folder")}<strong>${e(b.name)}</strong></span>`,
              e(b.region),
              e(b.created),
              button(
                "打开",
                "bucket.open",
                { name: b.name, region: b.region },
                "text",
              ),
            ]),
          ),
        ) +
        (c.bucketNext
          ? `<div class="pagination">${button("更多存储桶", "bucket.next")}</div>`
          : "")
      : panel(
          c.bucket,
          `<div class="panel-body"><div class="toolbar">${button("返回存储桶", "bucket.back", {}, "", "folder")}${button("根目录", "folder.open", { key: "" }, "text")}${c.prefix ? button("上级目录", "folder.parent", {}, "text") : ""}<form id="prefix-form" class="toolbar"><input name="prefix" aria-label="文件前缀" value="${e(c.prefix)}" placeholder="按完整路径前缀查找"><button class="button" type="submit">查找</button></form></div></div>${table(
            ["文件名", "大小", "更新时间", "操作"],
            c.items.map((r) => [
              `<span class="file-name">${icon(r.directory ? "folder" : "file")}${r.directory ? button(r.key, "folder.open", { key: r.key }, "text") : `<span class="mono">${e(r.key)}</span>`}</span>`,
              r.directory ? "—" : bytes(r.size),
              e(r.modified),
              r.directory
                ? ""
                : `<div class="toolbar">${button("下载", "object.download", { key: r.key }, "text")}${button("删除", "object.delete", { key: r.key }, "text danger")}</div>`,
            ]),
          )}<div class="pagination">${c.history.length ? button("上一页", "object.prev") : ""}${c.next ? button("下一页", "object.next") : ""}<span>每页最多 100 项</span></div>`,
        ))
  );
}
function dnsView() {
  const c = ctx();
  return (
    pageHead(
      c.domain ? button("新增记录", "dns.edit", {}, "primary", "plus") : "",
    ) +
    resourceControls("dns") +
    resourceError() +
    panel(
      c.domain || "域名列表",
      c.domain
        ? table(
            ["主机记录", "类型", "记录值", "TTL", "操作"],
            c.items.map((r, i) => [
              e(r.RR),
              badge(r.Type),
              `<span class="mono">${e(r.Value)}</span>`,
              e(r.TTL),
              `<div class="toolbar">${button("编辑", "dns.edit", { index: i }, "text")}${button("删除", "dns.delete", { index: i }, "text danger")}</div>`,
            ]),
          )
        : table(
            ["域名", "操作"],
            c.items.map((r) => [
              e(r.DomainName),
              button("管理解析", "domain.open", { name: r.DomainName }, "text"),
            ]),
          ),
    ) +
    pagination(c.total, 50, c.page)
  );
}
function cfView() {
  const c = ctx();
  return (
    pageHead(
      c.zone ? button("新增记录", "cf.edit", {}, "primary", "plus") : "",
    ) +
    resourceControls(
      "cloudflare",
      domainChoices(c, true).length
        ? select(
            "zone",
            "当前域名",
            domainChoices(c, true),
            c.zone || domainChoices(c, true)[0].value,
          )
        : "",
    ) +
    resourceError() +
    panel(
      c.zone ? c.zoneName || "解析记录" : "授权域名",
      c.zone
        ? table(
            ["名称", "类型", "内容", "代理", "TTL", "操作"],
            c.items.map((r, i) => [
              e(r.name),
              badge(r.type),
              `<span class="mono">${e(r.content || JSON.stringify(r.data || {}))}</span>`,
              badge(r.proxied ? "已开启" : "DNS only", r.proxied ? "warn" : ""),
              r.ttl === 1 ? "自动" : e(r.ttl),
              `<div class="toolbar">${button("编辑", "cf.edit", { index: i }, "text")}${button("删除", "cf.delete", { index: i }, "text danger")}</div>`,
            ]),
          )
        : table(
            ["域名", "状态", "操作"],
            c.items.map((r) => [
              e(r.name),
              badge(r.status, r.status === "active" ? "good" : ""),
              button(
                "管理解析",
                "zone.open",
                { id: r.id, name: r.name },
                "text",
              ),
            ]),
          ),
    ) +
    pagination(c.total, 50, c.page)
  );
}
function gtmView() {
  return `<div class="gtm-page ${ctx().gtmDetail ? "canvas-mode" : ""}">${pageHead() + resourceControls("gtm") + resourceError() + gtm.view(ctx()) + (ctx().tab === "history" || ctx().gtmDetail ? "" : pagination(ctx().total, 100, ctx().page))}</div>`;
}
const features = {
  balance_enabled: "钱包余额",
  devices_enabled: "设备管理",
  gift_card_enabled: "礼品卡",
  join_group_enabled: "加入群组",
  knowledge_base_enabled: "使用文档",
  orders_enabled: "订单记录",
  tickets_enabled: "工单",
  traffic_details_enabled: "流量明细",
};
const platforms = ["android", "windows", "macos", "linux", "ios", "tvos"];
function activePlan() {
  return state.plans?.find((p) => p.id === Number(planId)) || state.plans?.[0];
}
function configsView() {
  const plan = activePlan();
  if (plan) planId = plan.id;
  const r = currentVersion();
  const tabs = {
    editor: "配置与修订",
    targets: "发布目标",
    releases: "发布历史",
    templates: "结构模板",
    security: "加密与签名",
  };
  const controls = `<div class="toolbar">${button("新建方案", "plan.edit", {}, "", "plus")}${button("方案设置", "plan.edit", { id: plan?.id })}${button("新建草稿", "config.new", {}, "", "plus")}${button("按默认模板新建", "config.fromtemplate")}${r ? button("对比修订", "config.diff", { id: r.id }) : ""}${r ? button("预览", "config.preview", { id: r.id }) : ""}${r ? button("发布前检查", "config.check", { id: r.id }) : ""}</div>`;
  const versions = state.versions.filter((v) => v.plan_id === plan?.id);
  return (
    pageHead(controls) +
    `<div class="resource-controls">${select(
      "plan-picker",
      "客户端配置方案",
      (state.plans || []).map((p) => ({
        value: p.id,
        label: p.name + " · " + (p.clients || "未标记客户端版本"),
      })),
      plan?.id,
    )}<div class="notice" style="margin:0">各方案独立发布。编辑历史修订时保留原结构；保存已发布内容会生成新修订。</div></div><div class="tabs">${Object.entries(
      tabs,
    )
      .map(
        ([k, v]) =>
          `<button class="tab ${configTab === k ? "active" : ""}" data-action="config.tab" data-tab="${k}">${v}</button>`,
      )
      .join("")}</div>` +
    (configTab === "targets"
      ? targetsView()
      : configTab === "releases"
        ? releasesView()
        : configTab === "security"
          ? configSecurityView()
          : configTab === "templates"
            ? templatesView()
            : `<div class="config-layout"><aside class="versions">${[
                ...versions,
              ]
                .reverse()
                .map(
                  (v) =>
                    `<button class="version ${r?.id === v.id ? "active" : ""}" data-action="config.select" data-id="${v.id}"><strong>修订 r${v.revision} ${badge(statusNames[v.status] || v.status, v.status === "published" ? "good" : "")}</strong><span>${e(v.summary || "未填写说明")}<br>${e(date(v.created_at))}</span></button>`,
                )
                .join(
                  "",
                )}</aside>${r ? editorView(r) : panel("配置", empty("此方案还没有修订", "从结构模板创建草稿，或从其他方案参考 JSON。", "config.new", "新建草稿", "code"))}</div>`)
  );
}
function schemaFields(r) {
  return (
    `<p class="help">拖动 ↕ 或使用上移、下移调整同组顺序。字段顺序同步到完整 JSON 和发布文件；数组排序会改变客户端读取顺序。彻底删除及排序需保存修订后生效。</p>` +
    `<div class="toolbar config-fold-tools">${button("全部展开", "tree.expand", {open:"true"})}${button("全部折叠", "tree.expand", {open:"false"})}</div>` +
    configFields(r.content, r.schema, [], r.field_order || {}) +
    button("添加参数", "tree.add", { path: "[]" }, "text", "plus")
  );
}
function editorView(r) {
  return panel(
    `基于修订 r${r.revision} 编辑`,
    `<form id="config-form" class="panel-body"><input type="hidden" name="id" value="${r.id}"><div class="toolbar config-save-bar"><span class="config-dirty" role="status">${r._uiDirty ? "有未保存修改" : "当前修订已保存"}</span><button class="button primary" type="submit">保存修订</button>${button("保存并推送", "config.savepush", {}, "primary", "arrow")}${button("重新推送此修订", "config.publish", { id: r.id })}${button("基于此修订回滚推送", "config.rollback", { id: r.id }, "danger")}${r.status === "draft" ? button("删除草稿", "config.delete", { id: r.id }, "danger") : ""}</div><div class="toolbar" style="justify-content:space-between;margin-bottom:22px">${badge("结构快照 #" + r.template_id)}${button("本次变更", "config.localdiff", {}, "text")}${button("升级配置结构", "schema.upgrade", {}, "text")}${button(editorMode === "json" ? "结构表单" : "完整 JSON", "config.mode", {}, "text", "code")}</div>${select(
      "mode",
      "输出格式",
      Object.entries(modes).map(([value, label]) => ({ value, label })),
      r.mode,
    )}${field("summary", "本次修改说明", r.summary || "")}${editorMode === "json" ? field("content", "完整配置 JSON", JSON.stringify(orderedContent(r.content, r.field_order || {}), null, 2), "textarea", 'class="code" required') : `<div class="form-grid">${schemaFields(r)}</div>`}</form>`,
  );
}
function templatesView() {
  return panel(
    "不可变结构模板",
    table(
      ["模板", "字段数量", "使用情况", "操作"],
      (state.templates || []).map((t) => [
        e(t.name),
        Object.keys(t.schema.properties || {}).length,
        `${t.builtin ? badge("系统内置") + " · " : ""}${state.plans.filter((p) => p.template_id === t.id).length} 个方案 · ${state.versions.filter((v) => v.template_id === t.id).length} 个修订`,
        `<div class="toolbar">${button("查看 / 派生新模板", "template.edit", { id: t.id }, "text")}${t.builtin ? "" : button("删除", "template.delete", { id: t.id }, "text danger")}</div>`,
      ]),
    ),
    button("新增结构模板", "template.edit", {}, "primary", "plus"),
  );
}
function targetsView() {
  return panel(
    "多云发布目标",
    table(
      ["名称", "云账号", "存储位置", "公开地址", "操作"],
      state.targets.map((t) => [
        e(t.name),
        e(account(t.account_id)?.name || "账号已删除"),
        `<span class="mono">${e(t.bucket + "/" + t.key)}</span><span class="secondary">${e(t.region)}</span>`,
        `<a href="${e(t.url)}" target="_blank" rel="noreferrer">打开链接 ↗</a>`,
        `<div class="toolbar">${button("测试", "target.test", { id: t.id }, "text")}${button("编辑", "target.edit", { id: t.id }, "text")}${button("删除", "target.delete", { id: t.id }, "text danger")}</div>`,
      ]),
    ),
    button("添加目标", "target.edit", {}, "primary", "plus"),
  );
}
function releasesView() {
  return panel(
    "发布记录",
    table(
      ["版本", "目标", "状态", "时间", "校验 / 错误", "操作"],
      [...state.publications]
        .reverse()
        .map((p) => [
          e(
            "v" +
              (state.versions.find((v) => v.id === p.version_id)?.version ||
                p.version_id),
          ),
          e(p.target_name),
          badge(
            statusNames[p.status] || p.status,
            p.status === "success"
              ? "good"
              : p.status === "failed"
                ? "bad"
                : "",
          ),
          e(date(p.finished_at || p.started_at)),
          `<span class="mono" title="${e(p.checksum)}">${e(p.error || p.checksum?.slice(0, 16) || "—")}</span>`,
          p.status === "failed"
            ? button("重试", "config.retry", { id: p.id }, "text")
            : "—",
        ]),
    ),
  );
}
function configSecurityView() {
  return panel(
    "加密与签名",
    `<form id="config-security" class="panel-body"><div class="notice">输出协议保持兼容：明文 JSON、XOR + Base64，以及 fastcat-config-v2 签名封装。</div>${field("xor_key", state.settings.has_xor_key ? "XOR 密钥（已保存，留空不修改）" : "XOR 密钥", "", "password", 'autocomplete="new-password"')}${check("generate_signing", "生成 / 更换 Ed25519 签名密钥")}${state.settings.signing_public ? field("public", "签名公钥", state.settings.signing_public, "textarea", "readonly") : ""}<div class="help">更换签名密钥前，请同步更新客户端信任的公钥。</div><button class="button primary" style="margin-top:20px" type="submit">保存设置</button></form><div class="panel-body"><h3>迁移原签名密钥</h3><p class="help">填写 FCboard 解密后的 Base64 私钥及原公钥。先校验再确认导入；不修改 XOR 密钥，不自动推送配置。</p>${button("导入原签名密钥", "config.signing.import", {}, "primary")}</div>`,
  );
}
function eventsView() {
  return (
    pageHead(button("刷新", "refresh", {}, "", "refresh")) +
    panel("最近 1,000 条记录", eventsRows(state.events))
  );
}
function settingsView() {
  return (
    pageHead() +
    `<div class="settings-grid">${panel("登录安全", `<form id="password-form" class="panel-body">${field("old", "原密码", "", "password", 'required autocomplete="current-password"')}${field("password", "新密码", "", "password", 'required minlength="12" autocomplete="new-password"')}<button class="button primary" type="submit">修改密码并重新登录</button></form>`)}${panel(
      "数据备份",
      `<div class="panel-body"><p>备份包含云凭证和解密密钥，请保存在可信位置。Git 更新不会修改你的本地数据。</p><div class="toolbar">${button("下载完整备份", "backup", {}, "", "download")}${button("恢复备份", "restore", {}, "danger")}</div>${
        (state.restore_backups || []).length
          ? `<div class="section-label">恢复前自动备份</div>${state.restore_backups
              .slice(0, 20)
              .map((name) => button(name, "backup.local", { name }, "text"))
              .join("")}`
          : ""
      }<div class="section-label">从旧版迁移</div><p>支持导入旧版 state.json 和 APP_KEY。请在新安装中导入，不覆盖已添加的云账号。</p>${button("导入旧版数据", "import.v1", {}, "", "folder")}</div>`,
    )}${panel("运行环境", `<div class="panel-body"><p>原生 PHP ${e(boot.environment.php)} · 无数据库 · 无 Composer · 无前端构建</p>${boot.environment.missing.length ? `<div class="notice warn">请启用：${e(boot.environment.missing.join("、"))}</div>` : badge("运行环境就绪", "good")}<div class="section-label">更新项目</div><code>git pull --ff-only origin main</code><p style="margin-top:18px">就在当前网站目录执行，不套子目录。更新前请先从设置下载备份；_core/data 不会被 Git 覆盖。</p></div>`)}</div>`
  );
}
async function queryResources({ reuseGtmPage = false, refreshGtmPage = false } = {}) {
  const page = route,
    c = ctx(),
    serial = (c.serial || 0) + 1;
  c.serial = serial;
  c.error = "";
  c.gtmListLoading = false;
  let shownGtmCache = false;
  try {
    let result;
    if (
      ["dns", "cloudflare"].includes(page) &&
      (page === "dns" ? c.domain : c.zone) &&
      (!c.domainChoicesComplete || c.domainChoicesAccount !== String(c.account))
    ) {
      const choices = await loadDomainChoices(page === "cloudflare", c.account);
      if (c.serial !== serial) return;
      c.domainChoices = choices;
      c.domainChoicesComplete = true;
      c.domainChoicesAccount = String(c.account);
    }
    if (page === "servers") {
      result = await api("instances", {
        account_id: c.account,
        region: c.region,
        page: c.page,
        project: c.project || "",
      });
      if (c.serial !== serial) return;
      c.items = result.items;
      c.total = result.total;
    } else if (page === "storage") {
      if (!c.bucket) {
        result = await api("buckets", {
          account_id: c.account,
          region: c.region,
          marker: c.bucketMarker || "",
        });
        if (c.serial !== serial) return;
        c.buckets = result.items;
        if (result.warning) toast(result.warning, true);
        c.bucketNext = result.next;
        c.items = [];
      } else {
        result = await api("objects", {
          account_id: c.account,
          region: c.region,
          bucket: c.bucket,
          prefix: c.prefix,
          marker: c.marker,
        });
        if (c.serial !== serial) return;
        c.items = result.items;
        c.next = result.next;
      }
    } else if (page === "dns") {
      result = await api("dns.list", {
        account_id: c.account,
        domain: c.domain,
        page: c.page,
      });
      if (c.serial !== serial) return;
      c.items = c.domain
        ? result.DomainRecords?.Record || []
        : result.Domains?.Domain || [];
      if (!c.domain) {
        c.domainChoices = c.items.map((row) => ({
          value: row.DomainName,
          label: row.DomainName,
        }));
        c.domainChoicesComplete = c.items.length >= (result.TotalCount || 0);
        c.domainChoicesAccount = String(c.account);
      }
      c.ttlOptions = result.TtlOptions || [];
      c.total = result.TotalCount || c.items.length;
    } else if (page === "cloudflare") {
      result = await api(c.zone ? "cf.records" : "cf.zones", {
        account_id: c.account,
        zone: c.zone,
        page: c.page,
      });
      if (c.serial !== serial) return;
      c.items = result.result || [];
      if (!c.zone) {
        c.domainChoices = c.items.map((row) => ({
          value: row.id,
          label: row.name,
          plan: row.plan?.name || "",
        }));
        c.domainChoicesComplete =
          c.items.length >= (result.result_info?.total_count || 0);
        c.domainChoicesAccount = String(c.account);
      }
      c.total = result.result_info?.total_count || c.items.length;
    } else if (page === "gtm") {
      if (c.tab === "history") {
        c.gtmHistory = await api("gtm.history", { account_id: c.account });
        render();
        return;
      }
      const key = JSON.stringify([c.account, c.tab, c.page]);
      const pages = c.gtmListPages ??= new Map();
      const cached = pages.get(key);
      if (reuseGtmPage) {
        shownGtmCache = !!cached;
        c.raw = cached?.result ?? null;
        c.items = cached?.result.items ?? [];
        c.total = cached?.result.total ?? 0;
        if (!refreshGtmPage && cached && Date.now() - cached.time < 15000) {
          render();
          return;
        }
        c.gtmListLoading = true;
        render();
      }
      result = await api(`gtm.${c.tab}`, {
        account_id: c.account,
        page: c.page,
      }, { background: reuseGtmPage });
      if (c.serial !== serial) return;
      if (result !== cached?.result) {
        pages.set(key, { result, time: Date.now() });
        if (pages.size > 24) pages.delete(pages.keys().next().value);
      }
      c.raw = result;
      c.items = result.items;
      c.total = result.total;
      if (!reuseGtmPage) c.gtmDetail = null;
    }
  } catch (error) {
    if (c.serial !== serial) return;
    if (!shownGtmCache) c.items = [];
    c.error = error.message;
  }
  c.gtmListLoading = false;
  if (reuseGtmPage && (c.gtmDetail || document.querySelector("#gtm-inspector, #gtm-drawer"))) return;
  if (route === page) render();
}
function configContent(form) {
  const data = Object.fromEntries(new FormData(form));
  if (editorMode === "json") return JSON.parse(data.content);
  return readFields(form, currentVersion()?.content || {});
}
function dirtyConfig() {
  const form = document.querySelector("#config-form"),
    r = currentVersion();
  if (!form || !r) return false;
  try {
    return (
      JSON.stringify(r.schema) !== JSON.stringify(r._savedSchema || r.schema) ||
      JSON.stringify(r.field_order || {}) !==
        JSON.stringify(r._savedOrder || r.field_order || {}) ||
      JSON.stringify(configContent(form)) !==
        JSON.stringify(r._savedContent || r.content) ||
      form.elements.mode.value !== (r._savedMode || r.mode) ||
      form.elements.summary.value !== (r._savedSummary ?? r.summary ?? "")
    );
  } catch {
    return true;
  }
}
async function saveCurrentConfig() {
  const form = document.querySelector("#config-form");
  if (!form.reportValidity()) throw new Error("请检查配置字段");
  const data = Object.fromEntries(new FormData(form));
  configId = await api("config.save", {
    id: Number(data.id),
    expected_token: currentVersion().edit_token,
    plan_id: planId,
    template_id: currentVersion().template_id,
    content: configContent(form),
    schema: currentVersion().schema,
    field_order: currentVersion().field_order || {},
    mode: data.mode,
    summary: data.summary,
  });
  await refresh();
  return configId;
}
function editAccount(id) {
  const a = account(id);
  modal(
    a ? "编辑云账号" : "连接云账号",
    "凭证仅加密保存在本机。编辑时留空表示保留；不要求同时拥有账单、服务器和存储权限。",
    `<div class="form-grid">${field("name", "账号名称", a?.name || "", "text", 'required maxlength="100"')}${select(
      "provider",
      "云厂商",
      Object.entries(providers).map(([value, label]) => ({ value, label })),
      a?.provider || "aliyun",
    )}${select(
      "site",
      "账号站点",
      [
        { value: "china", label: "国内站" },
        { value: "international", label: "国际站" },
      ],
      a?.site || "china",
    )}${field("key", "AccessKey ID / SecretId / 公钥", "", "password", 'autocomplete="new-password"')}${field("secret", "AccessKey Secret / SecretKey / 私钥", "", "password", 'autocomplete="new-password"')}<div class="span-2">${field("token", "Cloudflare API Token / 临时安全令牌", "", "password", 'autocomplete="new-password"')}</div><div class="span-2">${field("note", "备注（最多 2000 字）", a?.note || "", "textarea", 'maxlength="2000" rows="5"')}<p class="help">卡片显示第一行非空备注。请勿填写密码、AccessKey 等敏感凭证。</p></div></div>${check("clear_token", "清除临时令牌（Cloudflare 不适用）")}${check("enabled", "启用此账号", a?.enabled ?? true)}`,
    async (data) => {
      await api("account.save", {
        ...Object.fromEntries(data),
        id: a?.id || 0,
        enabled: data.has("enabled"),
        clear_token: data.has("clear_token"),
      });
      toast("账号已保存");
      await refresh();
    },
  );
}
function editTarget(id) {
  const t = state.targets.find((t) => t.id === Number(id));
  modal(
    t ? "编辑发布目标" : "添加发布目标",
    "从统一账号中选择凭证。发布前请确保客户端可以读取公开地址。",
    `<div class="form-grid">${field("name", "目标名称", t?.name || "", "text", "required")}${select(
      "account_id",
      "云账号",
      accountOptions((a) => a.provider !== "cloudflare"),
      t?.account_id || "",
      "required",
    )}${field("region", "存储地域", (t?.region || (account(t?.account_id || accountOptions((a) => a.provider !== "cloudflare")[0]?.value)?.provider === "ucloud" ? "cn-bj" : "cn-hangzhou")), "text", "required")}${field("bucket", "Bucket", t?.bucket || "", "text", "required")}</div><div class="toolbar" style="margin-bottom:18px">${button("读取已有 Bucket", "target.buckets", {}, "", "folder")}<div id="target-buckets"></div></div>${field("key", "发布对象路径", t?.key || "config.json", "text", "required")}${field("url", "公开访问地址 / CDN（留空自动生成）", t?.url || "", "url")}${check("public_read", "发布时将配置对象设为公开可读", t?.public_read ?? false)}${check("enabled", "启用此目标", t?.enabled ?? true)}`,
    async (data) => {
      await api("target.save", {
        ...Object.fromEntries(data),
        id: t?.id || 0,
        enabled: data.has("enabled"),
        public_read: data.has("public_read"),
      });
      toast("发布目标已保存");
      await refresh();
    },
  );
}
function editDns(index, cf) {
  const c = ctx(),
    r = index !== undefined ? c.items[Number(index)] : null;
  const target = { account: c.account, domain: c.domain, zone: c.zone };
  const rootDomain = cf ? c.zoneName : c.domain;
  const prefix = r ? (cf ? dnsPrefix(r.name, rootDomain) : r.RR) : "";
  const types = ["A", "AAAA", "CNAME", "TXT", "MX", "NS", "SRV", "CAA"];
  const ttlOptions = [
    ...new Set([
      ...(cf
        ? [
            1,
            ...(c.zonePlan?.toLowerCase().includes("enterprise") ? [30] : []),
            60,
            120,
            300,
            600,
            1800,
            3600,
            7200,
            43200,
            86400,
          ]
        : c.ttlOptions?.length
          ? c.ttlOptions
          : [600, 1800, 3600, 43200, 86400]),
      ...(r ? [Number(cf ? r.ttl : r.TTL)] : []),
    ]),
  ].filter((value) => Number.isInteger(value) && value > 0);
  const ttl = select(
    "ttl",
    "TTL（缓存时间）",
    ttlOptions.map((value) => ({
      value,
      label:
        cf && value === 1
          ? "自动"
          : value < 60
            ? `${value} 秒`
            : value % 3600 === 0
              ? `${value / 3600} 小时（${value} 秒）`
              : value % 60 === 0
                ? `${value / 60} 分钟（${value} 秒）`
                : `${value} 秒`,
    })),
    r ? (cf ? r.ttl : r.TTL) : ttlOptions[0],
    "required",
  );
  modal(
    r ? "编辑解析记录" : "添加解析记录",
    cf
      ? "保存后将直接更新 Cloudflare 上的记录。"
      : "保存后将直接更新阿里云上的解析记录。",
    `<div class="form-grid">${field("name", "主机记录（前缀）", prefix, "text", 'required placeholder="@ 或 www"')}${field("root_domain", "根域名", rootDomain, "text", 'readonly aria-readonly="true"')}${select(
      "type",
      "记录类型",
      types.map((v) => ({ value: v, label: v })),
      r ? (cf ? r.type : r.Type) : "A",
    )}</div>${field("value", "记录值", r ? (cf ? r.content : r.Value) : "", "textarea")}${ttl}${field("priority", "优先级（MX / SRV 等）", r?.priority ?? r?.Priority ?? 10, "number", 'min="0"')}${cf ? check("proxied", "启用 Cloudflare 代理", r?.proxied) : ""}${cf ? `<details><summary>高级记录参数（SRV / CAA 等）</summary>${field("advanced", "JSON 参数", r?.data ? JSON.stringify({ data: r.data }, null, 2) : "{}", "textarea", 'class="code"')}</details>` : ""}`,
    async (data) => {
      if (cf) {
        const extra = JSON.parse(String(data.get("advanced") || "{}"));
        const payload = {
          type: data.get("type"),
          name: dnsFullName(data.get("name"), rootDomain),
          content: data.get("value"),
          ttl: Number(data.get("ttl")),
          proxied: data.has("proxied"),
          ...extra,
        };
        if (["MX", "SRV"].includes(payload.type))
          payload.priority = Number(data.get("priority"));
        payload.name = dnsFullName(data.get("name"), rootDomain);
        if (payload.proxied) payload.ttl = 1;
        if (payload.data) delete payload.content;
        await api("cf.save", {
          account_id: target.account,
          zone: target.zone,
          record: r?.id || "",
          payload,
        });
      } else
        await api("dns.save", {
          account_id: target.account,
          domain: target.domain,
          record: r?.RecordId || "",
          payload: {
            RR: dnsPrefix(
              dnsFullName(data.get("name"), rootDomain),
              rootDomain,
            ),
            Type: data.get("type"),
            Value: data.get("value"),
            TTL: Number(data.get("ttl")),
            Priority: Number(data.get("priority")),
          },
        });
      toast("解析记录已保存");
      await queryResources();
    },
    "保存",
    false,
    { drawer: true },
  );
  if (cf) {
    const form = document.querySelector("#modal-form"),
      ttlInput = form.elements.ttl,
      proxy = form.elements.proxied;
    let dnsOnlyTtl = String(r?.ttl ?? 1);
    const sync = () => {
      if (proxy.checked) {
        if (!ttlInput.disabled) dnsOnlyTtl = ttlInput.value;
        ttlInput.value = "1";
      } else if (ttlInput.disabled) ttlInput.value = dnsOnlyTtl;
      ttlInput.disabled = proxy.checked;
    };
    proxy.addEventListener("change", sync);
    sync();
  }
}
function securityTemplateFields(name = "template", allowEmpty = true) {
  return `<fieldset class="gtm-fieldset"><legend>规则模板（可多选）</legend>${[
    ["linux","Linux：TCP 22（SSH）"], ["windows","Windows：TCP 3389（远程桌面）"], ["web","网站：TCP 80、443（HTTP / HTTPS）"],
  ].map(([value,label]) => `<label style="display:flex;align-items:center;gap:10px;margin:12px 0"><input type="checkbox" name="${e(name)}" value="${value}" ${value === "linux" ? "checked" : ""}>${e(label)}</label>`).join("")}</fieldset><p class="help">所选模板合并端口，向所有 IPv4 来源放行；出站允许全部 IPv4 流量。${allowEmpty ? "全部取消则创建空安全组。" : "至少选择一项。"}IPv6 请另行添加规则。</p>`;
}
const subnetsForForm = new WeakMap();
const networkForms = new WeakMap();
async function instanceForm(reinstallId = "", sourceId = "") {
  const { account: accountId, region, items } = ctx();
  const provider = account(accountId)?.provider;
  if (!supportsServerTools(accountId) || !region) throw new Error("请先选择云账号和地域");
  const row = reinstallId ? items.find((item) => item.id === reinstallId) : null;
  if (reinstallId && !row) throw new Error("请先刷新实例列表");
  if (row && provider === "aliyun" && row.status !== "Stopped") throw new Error("请先关闭这台 ECS，等状态变为 Stopped 后再重装");
  const token = crypto.randomUUID();
  const required = "required maxlength=100";
  const choices = async (section, zone = "") => api("server.options", { account_id:accountId, region, section, zone });
  const copy = sourceId ? await api("instance.blueprint",{account_id:accountId,region,instance:sourceId}) : null;
  if (copy && (copy.bandwidth>100 || copy.disk>500 || !["yes","no"].includes(copy.public_ip))) throw new Error("源实例磁盘或带宽超出当前创建表单支持范围，请使用云厂商控制台创建同款");
  const initialCalls=await Promise.allSettled(row ? [choices("images")] : [choices("images"),choices("zones"),choices("groups"),api("network.catalog",{account_id:accountId,region})]);
  for (const result of initialCalls.slice(0,row ? 1 : 3)) if (result.status==="rejected") throw result.reason;
  const images=initialCalls[0].value;
  if (copy && !images.some(image=>image.value===copy.image)) images.push({value:copy.image,label:copy.image_label});
  const zones=row ? [] : initialCalls[1].value;
  const groups=row ? [] : initialCalls[2].value;
  const initialNetworks=!row && initialCalls[3].status==="fulfilled" ? initialCalls[3].value : null;
  const networkError=!row && initialCalls[3].status==="rejected" ? initialCalls[3].reason.message : "";
  const zone=preferredZone(zones,initialNetworks,copy?.zone || "");
  const types=row ? [] : await choices("types",zone);
  const subnets=initialNetworks?.subnets.slice() || [];
  const choose = (name, label, values) => select(name, label, values.length ? values : [{value:"",label:"没有可用选项"}], values[0]?.value || "", "required");
  const imageFamily = (image) => {
    const name = image.label.toLowerCase();
    return ["ubuntu","debian","centos","rocky","alma","windows","aliyun","tencent","anolis","opencloudos","fedora","suse"].find((family) => name.includes(family)) || "其他";
  };
  const families = [...new Set(images.map(imageFamily))];
  const imageOptions = () => images.filter((image) => imageFamily(image) === families[0]);
  let quotedConfig = "";
  const pricingKey = (form) => JSON.stringify(["zone","type","subnet","group","disk","image","public_ip","network_charge","bandwidth","charge_type","months","vpc"].map((name) => String(form.get(name) || "")));
  modal(
    row ? "重装系统" : copy ? "新建同款服务器" : "创建服务器",
    row ? `${row.name} · ${region}。重装会清除系统盘数据，请先备份。` : `${region} · 创建 1 台实例，请先选择计费方式并查询价格。`,
    `${copy ? `<input type="hidden" name="source_instance" value="${e(copy.source_id)}"><input type="hidden" name="source_checksum" value="${e(copy.checksum)}"><div class="notice">仅复制配置，不复制文件或软件，不复用 IP。系统盘类型：${e(copy.system_disk.type)}；新建空数据盘：${e(copy.data_disks.map(d=>d.type + " / " + d.size + " GiB").join("、") || "无")}。原安全组全部保留，可另外选择附加安全组。购买时长与自动续费请重新确认。</div>` : ""}<div class="form-grid">${row ? "" :
      field("name", "实例名称", "", "text", required) +
      select("charge_type", "实例计费", [{value:"hourly",label:"按量付费"},{value:"monthly",label:"包月"}], "hourly") +
      `<div id="create-auto-renew">${check("auto_renew", "到期自动续费（按所选购买时长续费并扣款）")}</div>` +
      select("months", "购买时长", [1,2,3,6,12].map((value) => ({value,label:value + " 个月"})), 1) +
      select("zone", "可用区", zones,zone,"required") +
      select("cpu_filter", "CPU 核数", [{value:"",label:"全部核数"}]) +
      select("memory_filter", "内存", [{value:"",label:"全部内存"}]) +
      choose("type", "实例规格", types) +
      '<p class="help" id="instance-spec-details" aria-live="polite"></p>' +
      choose("vpc", "专有网络（VPC）", initialNetworks?.vpcs || []) +
      choose("subnet", provider === "aliyun" ? "交换机" : "子网", subnets.filter(s=>s.zone===zone)) +
      choose("group", "安全组", groups) +
      networkFields(provider) +
      `<fieldset class="gtm-fieldset"><legend>创建安全组</legend>${field("new_group_name", "新安全组名称")}${field("new_group_description", "说明", "服务器安全组")}${securityTemplateFields("new_group_template")}${button("创建并选中", "security.group.inline", { account:accountId, region, token:crypto.randomUUID() }, "text")}<p class="help">将按所选模板添加规则，创建后可继续调整。</p></fieldset>` +
      field("disk", "系统盘（GiB）", 50, "number", "required min=20 max=500") +
      select("public_ip", "公网 IPv4", [{value:"no",label:"不分配"},{value:"yes",label:"分配公网 IP"}], "no") +
      select("network_charge", "公网计费", [{value:"traffic",label:"按流量计费"},{value:"bandwidth",label:"按带宽计费"}], "traffic") +
      field("bandwidth", "公网带宽上限（Mbps）", 1, "number", "min=1 max=100")}${
      choose("image_family", "系统类型", families.map((name) => ({value:name,label:name}))) + choose("image", "系统版本", imageOptions())}${
      (row ? '<p class="help">公共镜像重装需要设置登录密码。可填写原密码继续使用。</p>' : "") +
      field("password", row ? "登录密码（可填写原密码）" : "新系统登录密码", "", "password", 'required minlength="12" maxlength="30" autocomplete="new-password"')}</div>${row ? "" : '<div class="notice" id="instance-price" aria-live="polite">请先查询价格</div>'}`,
    async (form) => {
      if (!row) networkForms.get(document.querySelector("#modal-form"))?.assertReady();
      const parameters = { ...Object.fromEntries(form), account_id:accountId, region, instance:reinstallId, token, vpc:subnets.find((item) => item.value === form.get("subnet"))?.vpc || "" };
      const key = pricingKey(form);
      if (!row && quotedConfig !== key) {
        const response = await api("instance.quote", parameters);
        const box = document.querySelector("#instance-price");
        const monthly = form.get("charge_type") === "monthly";
        if (monthly) {
          const currency = response.PriceInfo?.Price?.Currency || response.Price?.Currency || (account(accountId)?.site === "international" ? "USD" : "CNY");
          const price = provider === "aliyun" ? response.PriceInfo?.Price?.TradePrice : response.Price?.OrderPrice?.DiscountPrice;
          const instancePrice = response.Price?.InstancePrice?.DiscountPrice;
          const bandwidthPrice = response.Price?.BandwidthPrice?.DiscountPrice;
          const total = price ?? (instancePrice != null ? Number(instancePrice) + Number(bandwidthPrice || 0) : null);
          if (total == null || !Number.isFinite(Number(total))) throw new Error("云端没有返回包月总价，请重新询价");
          box.textContent = `${form.get("months")} 个月购买总价 ${Number(total).toFixed(2)} ${currency}。`;
          if (form.get("public_ip") === "yes" && form.get("network_charge") === "traffic") {
            const traffic = response.Price?.BandwidthPrice;
            box.textContent += traffic?.ChargeUnit === "GB" ? `公网流量另计 ${traffic.UnitPriceDiscount} ${currency} / GB。` : "公网流量按实际用量另计。";
          }
        } else if (provider === "aliyun") {
          const price = response.PriceInfo?.Price;
          if (!price || price.TradePrice == null || !price.Currency) throw new Error("云端没有返回完整价格，请重新询价");
          const hourly = Number(price.TradePrice);
          if (!Number.isFinite(hourly) || hourly < 0) throw new Error("云端报价无效，请重新询价");
          const traffic = form.get("public_ip") === "yes" && form.get("network_charge") === "traffic";
          box.textContent = `预计${traffic ? "服务器固定费用" : "总费用"} ${(hourly * 720).toFixed(2)} ${price.Currency} / 月；按量标准 ${hourly} ${price.Currency} / 小时。${traffic ? "公网流量按实际用量另计，流量单价需以云端计费规则核对。" : ""}`;
        } else {
          const prices = Object.entries(response.Price || {}).filter(([name,value]) => ["InstancePrice", "BandwidthPrice"].includes(name) && value && typeof value === "object" && (name !== "BandwidthPrice" || form.get("public_ip") === "yes"));
          if (!prices.length || prices.some(([,value]) => value.UnitPriceDiscount == null || !value.ChargeUnit)) throw new Error("云端没有返回完整按量价格，请重新询价");
          const currency = response.Price.Currency || (account(accountId)?.site === "international" ? "USD" : "CNY");
          let hourly = 0;
          const standards = prices.map(([name, value]) => {
            const amount = Number(value.UnitPriceDiscount);
            if (!Number.isFinite(amount) || amount < 0) throw new Error("云端报价无效，请重新询价");
            const unit = String(value.ChargeUnit).toUpperCase();
            if (unit === "HOUR") hourly += amount;
            else if (unit !== "GB" || name !== "BandwidthPrice") throw new Error("暂不支持该计费单位，请核对云端报价");
            return `${name === "InstancePrice" ? "服务器及系统盘" : "公网网络"} ${amount} ${currency} / ${unit === "HOUR" ? "小时" : "GB"}`;
          });
          const traffic = form.get("public_ip") === "yes" && form.get("network_charge") === "traffic";
          box.textContent = `预计${traffic ? "服务器固定费用" : "总费用"} ${(hourly * 720).toFixed(2)} ${currency} / 月；${standards.join("；")}。${traffic ? "每月费用为固定费用加实际公网流量费用。" : ""}`;
        }
        if (!monthly) box.textContent += "按连续运行 30 天（720 小时）估算，实际以云端账单为准。";
        box.textContent += form.get("public_ip") === "yes"
          ? `。公网 IPv4，${form.get("bandwidth")} Mbps 上限，${form.get("network_charge") === "traffic" ? "流量费随实际用量计收" : "按带宽计费"}。`
          : "。未分配公网 IP，当前报价不包含公网访问。";
        if (pricingKey(new FormData(document.querySelector("#modal-form"))) !== key) throw new Error("配置已更改，请重新询价");
        quotedConfig = key;
        document.querySelector('#modal-form button[type=submit]').textContent = "确认价格并创建";
        return false;
      }
      const result = await api(row ? "instance.reinstall" : "instance.create", {
        ...Object.fromEntries(form), account_id: accountId, region, instance: reinstallId, token, confirmed:true,
        vpc: subnets.find((item) => item.value === form.get("subnet"))?.vpc || "",
      });
      toast([row ? "重装请求已提交" : "创建请求已提交", ...(result.instances || []), result.request_id].filter(Boolean).join(" · "));
      if (route === "servers" && ctx().account === accountId && ctx().region === region) await queryResources();
    },
    row ? "确认重装" : "查询价格",
    Boolean(row),
  );
  const imageForm = document.querySelector("#modal-form");
  subnetsForForm.set(imageForm, subnets);
  if (!row) imageForm.addEventListener("change", () => {
    if (quotedConfig && pricingKey(new FormData(imageForm)) !== quotedConfig) {
      quotedConfig = "";
      imageForm.querySelector("#instance-price").textContent = "配置已更改，请重新查询价格";
      imageForm.querySelector('button[type=submit]').textContent = "查询价格";
    }
  });
  const passwordInput = imageForm.elements.password;
  const passwordBox = document.createElement("div");
  passwordBox.className = "password-control";
  passwordInput.replaceWith(passwordBox);
  passwordBox.append(passwordInput);
  const passwordToggle = document.createElement("button");
  passwordToggle.type = "button";
  passwordToggle.className = "button text password-toggle";
  passwordToggle.setAttribute("aria-label", "显示密码");
  passwordToggle.setAttribute("aria-pressed", "false");
  passwordToggle.innerHTML = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="password-eye-slash" d="m3 3 18 18" hidden/></svg>';
  passwordToggle.addEventListener("click", () => {
    const visible = passwordInput.type === "password";
    passwordInput.type = visible ? "text" : "password";
    passwordToggle.setAttribute("aria-label", visible ? "隐藏密码" : "显示密码");
    passwordToggle.title = visible ? "隐藏密码" : "显示密码";
    passwordToggle.setAttribute("aria-pressed", String(visible));
    passwordToggle.querySelector(".password-eye-slash").toggleAttribute("hidden", !visible);
  });
  passwordBox.append(passwordToggle);
  imageForm.elements.image_family.addEventListener("change", () => {
    imageForm.elements.image.replaceChildren(...images.filter((image) => imageFamily(image) === imageForm.elements.image_family.value).map((image) => new Option(image.label,image.value)));
  });
  if (!row) {
    const form = document.querySelector("#modal-form");
    const syncNetwork = () => {
      form.elements.months.disabled = form.elements.charge_type.value !== "monthly";
      form.elements.auto_renew.disabled = form.elements.months.disabled;
      form.querySelector("#create-auto-renew").hidden = form.elements.months.disabled;
      const enabled = form.elements.public_ip.value === "yes";
      form.elements.network_charge.disabled = !enabled;
      form.elements.bandwidth.disabled = !enabled;
      form.elements.bandwidth.required = enabled;
    };
    form.elements.public_ip.addEventListener("change", syncNetwork);
    form.elements.charge_type.addEventListener("change", syncNetwork);
    syncNetwork();
    const details = () => {
      const selected = types.find((item) => item.value === form.elements.type.value);
      form.querySelector("#instance-spec-details").textContent = selected
        ? [selected.cpu ? selected.cpu + " 核 CPU" : "", selected.memory ? selected.memory + " GB 内存" : "", selected.family, selected.value].filter(Boolean).join(" · ")
        : "没有匹配的规格";
    };
    const filterTypes = () => {
      const previous = form.elements.type.value;
      const values = types.filter((item) =>
        (!form.elements.cpu_filter.value || String(item.cpu) === form.elements.cpu_filter.value) &&
        (!form.elements.memory_filter.value || String(item.memory) === form.elements.memory_filter.value));
      form.elements.type.replaceChildren(...(values.length ? values : [{value:"",label:"没有匹配的规格"}]).map((item) => new Option(item.label,item.value)));
      if (values.some((item) => item.value === previous)) form.elements.type.value = previous;
      details();
    };
    const updateFilters = () => {
      for (const [name, key, label, unit] of [["cpu_filter","cpu","全部核数"," 核"],["memory_filter","memory","全部内存"," GB"]]) {
        const values = [...new Set(types.map((item) => item[key]).filter(Boolean))].sort((a,b) => a-b);
        form.elements[name].replaceChildren(new Option(label,""), ...values.map((value) => new Option(value+unit,String(value))));
      }
      filterTypes();
    };
    form.elements.cpu_filter.addEventListener("change", filterTypes);
    form.elements.memory_filter.addEventListener("change", filterTypes);
    form.elements.type.addEventListener("change", details);
    updateFilters();
    if (copy) {
      const warnings=[];
      for (const name of ["name","zone","type","subnet","group","disk","charge_type","public_ip","network_charge","bandwidth"]) {
        const control=form.elements[name];control.value=String(copy[name]);
        if (control.tagName==="SELECT" && control.value!==String(copy[name])) {
          control.prepend(new Option("原配置不可用，请重新选择："+copy[name],"",true,true));
          control.value=""; warnings.push(name);
        }
      }
      form.elements.image_family.value=imageFamily(images.find(image=>image.value===copy.image));
      form.elements.image_family.dispatchEvent(new Event("change"));
      form.elements.image.value=copy.image;
      if (!form.elements.image.value) throw new Error("原镜像不可用，请重新打开创建表单");
      syncNetwork();details();
      if (warnings.length) form.querySelector(".dialog-error").textContent="部分原配置不可用，请选择替代选项后查询价格："+warnings.join("、");
    }
    networkForms.set(form,attachServerNetwork({form,provider,accountId,region,zones,initial:initialNetworks,initialError:networkError,original:copy,groups,subnets,api,
      onInvalidate:()=>{
        quotedConfig="";
        form.querySelector("#instance-price").textContent="网络已变更，请重新查询价格";
        form.querySelector('button[type=submit]').textContent="查询价格";
      },
      onZone:async selected=>{
        types.splice(0,types.length);
        form.elements.type.replaceChildren(new Option("正在读取规格…",""));
        const nextTypes=await choices("types",selected);
        if (!form.isConnected || form.elements.zone.value!==selected) return;
        types.splice(0,types.length,...nextTypes);updateFilters();
      },
    }));
  }
}

function securityRuleCards(group, rules, accountId, region) {
  const aliyun = account(accountId)?.provider === "aliyun";
  const rows = aliyun
    ? rules.map((rule) => [rule.Direction === "egress" ? "out" : "in", rule])
    : [["in", rules["入站"]], ["out", rules["出站"]]].flatMap(([direction, items]) => items.map((rule) => [direction, rule]));
  return ["in", "out"].map((direction) => {
    const cards = rows.filter(([side]) => side === direction).map(([, rule]) => {
      const inbound = direction === "in";
      const cidr = aliyun
        ? (inbound ? rule.SourceCidrIp || rule.Ipv6SourceCidrIp : rule.DestCidrIp || rule.Ipv6DestCidrIp)
        : rule.CidrBlock || rule.Ipv6CidrBlock;
      const protocol = String(aliyun ? rule.IpProtocol : rule.Protocol).toUpperCase();
      const port = aliyun ? String(rule.PortRange || "").replace("/", "-") : rule.Port;
      const policy = /^(accept)$/i.test(aliyun ? rule.Policy : rule.Action) ? "allow" : "deny";
      const description = (aliyun ? rule.Description : rule.PolicyDescription) || "";
      const id = aliyun ? rule.SecurityGroupRuleId : rule.PolicyIndex;
      const advanced = aliyun
        ? rule.SourceGroupId || rule.DestGroupId || rule.SourcePrefixListId || rule.DestPrefixListId || (inbound ? rule.DestCidrIp || rule.Ipv6DestCidrIp : rule.SourceCidrIp || rule.Ipv6SourceCidrIp) || (rule.SourcePortRange && rule.SourcePortRange !== "-1/-1")
        : rule.SecurityGroupId || Object.values(rule.AddressTemplate || {}).some(Boolean) || Object.values(rule.ServiceTemplate || {}).some(Boolean);
      const editable = id != null && (aliyun || Number(rules.version) > 0) && cidr && !advanced && ["TCP", "UDP", "ALL", "ICMP", "ICMPV6", "GRE"].includes(protocol);
      const entry = { group, id, direction, cidr, protocol, port, policy, description, version: rules.version ?? "", priority: rule.Priority ?? 1 };
      return `<fieldset class="gtm-fieldset"><legend>${e(cidr || rule.SecurityGroupId || "高级规则")}</legend><div class="toolbar">${badge(policy === "allow" ? "允许" : "拒绝", policy === "allow" ? "good" : "bad")}${e(protocol)} · ${e(port || "全部端口")}${editable ? button("编辑", "security.rule.edit", { rule: JSON.stringify(entry), account: accountId, region }, "text") : ""}</div>${description ? `<p class="help">${e(description)}</p>` : ""}</fieldset>`;
    }).join("");
    const added = {group,id:"",direction,cidr:"0.0.0.0/0",protocol:"TCP",port:"",policy:"allow",description:"",version:rules.version ?? "",priority:1};
    return `<section><h3>${direction === "in" ? "入站规则" : "出站规则"}</h3>${button("添加规则", "security.rule.edit", {rule:JSON.stringify(added),account:accountId,region}, "text")}${cards || '<p class="help">暂无规则</p>'}</section>`;
  }).join("");
}

const actions = {
  "server.network.refresh": async () => { await networkForms.get(document.querySelector("#modal-form"))?.refresh(); },
  "config.signing.import": () => {
    modal("导入原签名密钥", "请填写解密后的密钥，不要填写数据库密文或 APP_KEY。", field("signing_private","签名私钥（Base64）","","password",'required autocomplete="new-password" maxlength="200"') + field("signing_public","原签名公钥（Base64）","","text",'required autocomplete="off" maxlength="100"'), async (form) => {
      const keys = {signing_private:String(form.get("signing_private")).trim(),signing_public:String(form.get("signing_public")).trim()};
      const result = await api("config.signing.check",keys);
      setTimeout(() => modal("确认导入签名密钥", "公私钥校验通过。请与原客户端信任的公钥核对。导入前自动备份当前数据；不会推送 OSS。", field("public","校验通过的公钥",result.signing_public,"textarea","readonly"), async () => {
        await api("config.signing.import",{...keys,confirmed:true});
        keys.signing_private = "";
        toast("原签名密钥已导入，XOR 密钥保持不变");
        await refresh();
      }, "确认导入"),0);
    }, "校验密钥");
  },

  "security.group.inline": async (d) => {
    const form = document.querySelector("#modal-form");
    const selected = subnetsForForm.get(form)?.find((item) => item.value === form.elements.subnet.value);
    const result = await api("security.group.create", { account_id:d.account,region:d.region,token:d.token,template:new FormData(form).getAll("new_group_template").join(",") || "empty",name:form.elements.new_group_name.value,description:form.elements.new_group_description.value,vpc:selected?.vpc || "" });
    if (!form.isConnected) return;
    if (![...form.elements.group.options].some(option => option.value === result.id)) form.elements.group.add(new Option(result.name,result.id));
    const createButton = form.querySelector('[data-action="security.group.inline"]');
    if (createButton) createButton.dataset.token = crypto.randomUUID();
    form.elements.group.value = result.id;
    networkForms.get(form)?.groupAdded({value:result.id,label:result.name,vpc:selected?.vpc || ""});
    form.elements.group.dispatchEvent(new Event("change", {bubbles:true}));
    toast(result.warning || "安全组已创建并选中，规则模板已应用", Boolean(result.warning));
  },
  "security.group.create": async () => {
    const {account:accountId,region} = ctx();
    const aliyun = account(accountId)?.provider === "aliyun";
    const token = crypto.randomUUID();
    const vpcs = aliyun ? await api("server.options", {account_id:accountId,region,section:"vpcs"}) : [];
    modal("创建安全组", region + " · 按所选模板初始化规则。", field("name","名称","","text","required maxlength=60") + field("description","说明","服务器安全组","text","required maxlength=100") + (aliyun ? select("vpc","专有网络（VPC）",vpcs,vpcs[0]?.value || "") : "") + securityTemplateFields(), async (form) => {
      const result = await api("security.group.create", {...Object.fromEntries(form),template:form.getAll("template").join(",") || "empty",account_id:accountId,region,token});
      toast(result.warning || "安全组已创建", Boolean(result.warning));
      setTimeout(() => actions["security.groups"]({}).catch(error => toast(error.message,true)), 0);
    }, "创建");
  },
  "security.group.template": ({id,account:accountId,region}) => {
    modal("应用规则模板", "向该安全组添加初始规则，会影响所有绑定此安全组的资源。保留已有规则，跳过完全相同的规则。", securityTemplateFields("template",false), async (form) => {
      const template = form.getAll("template").join(",");
      if (!template) throw new Error("请至少选择一个规则模板");
      await api("security.group.template", {...Object.fromEntries(form),template,account_id:accountId,region,group:id,confirmed:true});
      toast("规则模板已应用");
      setTimeout(() => actions["security.rules"]({id}).catch(error => toast(error.message,true)),0);
    }, "应用模板");
  },
  "instance.renewal": ({id}) => {
    const c=ctx(); const row=c.items.find(item=>item.id===id);
    if (!row || typeof row.auto_renew !== "boolean") throw new Error("请刷新读取真实续费状态");
    const accountId=c.account, region=c.region, enabled=!row.auto_renew;
    confirm(enabled ? "开启自动续费" : "关闭自动续费", enabled ? "到期将由云厂商自动续费并扣款。腾讯云按原购买周期；阿里云沿用现有续费周期，未设置时为 1 个月。" : "关闭后需要手动续费，请留意实例到期时间。",id,async()=>{
      const result=await api("instance.renewal",{account_id:accountId,region,instance:id,enabled,confirmed:true});
      await queryResources();
      toast(result.confirmed ? "云端已确认自动续费设置" : "已提交，云端状态尚未确认，请稍后刷新",!result.confirmed);
    });
  },
  "instance.renew": ({id}) => {
    const c=ctx(), accountId=c.account, region=c.region;
    const row=c.items.find(item=>item.id===id);
    let quote=null;
    modal("续费服务器",`${row?.name || id} · 当前到期：${date(row?.expires)}。续费保持自动续费状态，腾讯云同时续费挂载的弹性数据盘。`,select("months","续费时长",[1,2,3,6,12].map(value=>({value,label:value+" 个月"})),1) + '<div id="renew-price" class="notice">请先查询续费价格</div>',async(data,form)=>{
      const months=Number(data.get("months"));
      if (!quote || quote.months!==months) {
        quote=await api("instance.renew.quote",{account_id:accountId,region,instance:id,months});
        form.querySelector("#renew-price").textContent=`续费 ${months} 个月，总价 ${quote.amount} ${quote.currency}。报价有效期 10 分钟，确认后扣款。`;
        form.querySelector('button[type="submit"]').textContent="确认价格并续费";
        return false;
      }
      const token=quote.token;quote=null;
      await api("instance.renew.submit",{account_id:accountId,region,instance:id,months,quote_token:token,confirmed:true});
      toast("续费请求已提交，请核对更新后的到期时间");
      if (ctx().account===accountId && ctx().region===region) {
        try { await queryResources(); } catch { toast("续费已提交，但列表刷新失败，请稍后手动刷新",true); }
      }
    },"查询续费价格");
    const form=document.querySelector("#modal-form");
    form.elements.months.addEventListener("change",()=>{
      quote=null;form.querySelector("#renew-price").textContent="时长已变更，请重新查询价格";
      form.querySelector('button[type="submit"]').textContent="查询续费价格";
    });
  },
  "instance.same": ({id}) => instanceForm("",id),
  "instance.create": () => instanceForm(),
  "instance.reinstall": ({ id }) => instanceForm(id),
  "security.rule.edit": (d) => {
    const rule = JSON.parse(d.rule);
    const isAliyun = account(d.account)?.provider === "aliyun";
    const options = (values) => values.map((value) => ({ value, label: value }));
    let completed = false;
    modal(rule.id === "" ? "添加安全组规则" : "编辑安全组规则", `${rule.group} · ${rule.direction === "in" ? "入站" : "出站"}。修改会影响所有使用该安全组的资源。`,
      `<fieldset class="gtm-fieldset"><legend>访问规则</legend><div class="form-grid">${field("cidr", "IP 网段（CIDR）", rule.cidr, "text", "required")}${
        select("protocol", "协议", options(["TCP","UDP","ALL","ICMP","ICMPV6","GRE"]), rule.protocol)}${
        field("port", rule.id === "" ? "端口或范围（多个用逗号分隔）" : "端口或范围", rule.protocol === "ALL" ? "" : rule.port, "text", 'placeholder="22,80,443,8000-9000"') + '<p class="help">仅 TCP / UDP 使用端口；其他协议忽略此项。添加时支持中英文逗号，重复项自动去重。</p>'}${
        select("policy", "策略", [{ value:"allow", label:"允许" }, { value:"deny", label:"拒绝" }], rule.policy)}${
        isAliyun ? field("priority", "优先级", rule.priority, "number", "min=1 max=100 required") : ""}${
        field("description", "说明", rule.description)}</div></fieldset>`,
      async (data, form) => {
        if (completed) {
          setTimeout(() => actions["security.rules"]({id:rule.group}).catch(error => toast(error.message,true)), 0);
          return;
        }
        const result = await api("security.rule.edit", { ...rule, ...Object.fromEntries(data), confirmed:true, account_id:d.account, region:d.region });
        completed = true;
        if (result.results?.length) {
          form.querySelector("fieldset").innerHTML = `<legend>添加结果</legend>${table(["端口", "结果"], result.results.map(row => [e(row.port), row.status === "success" ? "已添加" : row.status === "skipped" ? "未提交" : `未确认，请先刷新规则核对：${e(row.error)}`]))}<p class="help">每个端口或范围对应一条规则。已添加的规则会保留；未确认的规则请先核对云端状态，避免重复添加。</p>`;
          form.querySelector('[type="submit"]').textContent = "关闭并刷新规则";
          return false;
        }
        toast("安全组规则已保存");
        setTimeout(() => actions["security.rules"]({id:rule.group}).catch(error => toast(error.message,true)), 0);
      }, "确认保存");
  },
  "security.groups": async (d) => {
    const { account: accountId, region } = ctx();
    const page = Number(d.page || 1);
    const result = await api("security.groups", { account_id: accountId, region, page });
    if (route !== "servers" || ctx().account !== accountId || ctx().region !== region) return;
    modal("安全组", region, table(["名称", "安全组 ID", "说明", "规则"], result.items.map((row) => [
      e(row.name), e(row.id), e(row.description), button("查看规则", "security.rules", { id: row.id }, "text"),
    ])) + `<div class="toolbar">${button("创建安全组", "security.group.create", {}, "primary", "plus")}${page > 1 ? button("上一页", "security.groups", { page: page - 1 }, "text") : ""}${page * 20 < result.total ? button("下一页", "security.groups", { page: page + 1 }, "text") : ""}</div>`, async () => {}, "关闭");
  },
  "security.rules": async ({ id }) => {
    const { account: accountId, region } = ctx();
    const rules = await api("security.rules", { account_id: accountId, region, group: id });
    if (route === "servers" && ctx().account === accountId && ctx().region === region) {
      modal("安全组规则", id, button("应用规则模板", "security.group.template", {id,account:accountId,region}, "text") + securityRuleCards(id, rules, accountId, region), async () => {}, "关闭");
    }
  },
  "modal.close": () => dialog.close(),
  refresh: () => refresh(),
  logout: async () => {
    notifications.reset();
    certificates.reset();
    await api("logout");
    boot = await api("boot");
    auth();
  },
  "account.note": ({id}) => {
    const a=account(id); if (!a?.note) return;
    modal("账号备注",a.name,field("note","完整备注",a.note,"textarea",'readonly rows="12"') + button("复制备注","account.note.copy",{id},"text"),async()=>{},"关闭");
    dialog.classList.add("account-note-dialog");
    dialog.addEventListener("close",()=>dialog.classList.remove("account-note-dialog"),{once:true});
  },
  "account.note.copy": async ({id}) => {
    if (!navigator.clipboard) throw new Error("请在文本框内全选复制，或使用 HTTPS 访问");
    await navigator.clipboard.writeText(account(id)?.note || "");
    toast("备注已复制");
  },
  "account.edit": (d) => editAccount(d.id),
  "account.open": async (d) => {
    resource[d.route] = {
      account: d.id,
      region: defaults[account(d.id).provider] || "cn-hangzhou",
      page: 1,
      items: [],
      history: [],
      prefix: "",
      marker: "",
      bucket: "",
      total: 0,
      tab: "list",
    };
    location.hash = "#/" + d.route;
    await new Promise((resolve) => setTimeout(resolve, 0));
    route = d.route;
    await queryResources();
  },
  "account.billing.details": ({id}) => {
    const bill = account(id)?.billing;
    if (!bill?.query_details) throw new Error("请先点击余额重新查询，生成账单详情");
    modal("账单查询详情", "以下为最近查询的云端金额、月份及请求编号，不包含访问密钥。可复制给我们排查。", field("details","查询结果",JSON.stringify({synced_at:date(bill.synced_at),currency:bill.currency,current:bill.current,previous:bill.previous,queries:bill.query_details},null,2),"textarea",'readonly rows="20"'),async()=>{},"关闭");
  },
  "account.billing": async (d) => {
    const bill = await api("billing", { account_id: d.id });
    toast(`查询完成：本月 ${bill.current.toFixed(2)}，上月 ${bill.previous.toFixed(2)} ${bill.currency}`);
    await refresh();
  },
  "account.test": async (d) => {
    await api("cf.test", { account_id: d.id });
    toast("Cloudflare Token 验证通过");
  },
  "account.delete": (d) => {
    const a = account(d.id);
    confirm(
      "删除云账号",
      "删除本地凭证，不会删除云端资源。被发布目标引用的账号不能删除。",
      a.name,
      async (confirmed) => {
        await api("account.delete", { id: a.id, confirmed });
        toast("云账号已删除");
        await refresh();
      },
    );
  },
  page: async (d) => {
    ctx().page = Number(d.page);
    await queryResources();
  },
  "bucket.open": async (d) => {
    Object.assign(ctx(), {
      bucket: d.name,
      region: d.region,
      prefix: "",
      marker: "",
      history: [],
    });
    await queryResources();
  },
  "bucket.back": async () => {
    ctx().bucket = "";
    ctx().bucketMarker = "";
    await queryResources();
  },
  "bucket.next": async () => {
    ctx().bucketMarker = ctx().bucketNext;
    await queryResources();
  },
  "folder.open": async (d) => {
    Object.assign(ctx(), { prefix: d.key, marker: "", history: [] });
    await queryResources();
  },
  "folder.parent": async () => {
    const parts = ctx().prefix.replace(/\/$/, "").split("/");
    parts.pop();
    Object.assign(ctx(), {
      prefix: parts.length ? parts.join("/") + "/" : "",
      marker: "",
      history: [],
    });
    await queryResources();
  },
  "object.next": async () => {
    const c = ctx();
    c.history.push(c.marker);
    c.marker = c.next;
    await queryResources();
  },
  "object.prev": async () => {
    ctx().marker = ctx().history.pop() || "";
    await queryResources();
  },
  "object.upload": () => {
    const c = { ...ctx() };
    modal(
      "上传文件",
      `上传到 ${c.bucket}。同名对象会被覆盖；单文件最大 20 MB，不修改公开访问权限。`,
      field("file", "选择文件", "", "file", "required") +
        field("key", "对象路径（留空使用当前目录 + 文件名）", c.prefix),
      async (data, form) => {
        const file = form.querySelector("[type=file]").files[0];
        if (file.size > 20 * 1024 * 1024) throw new Error("单文件最大 20 MB");
        let key = String(data.get("key") || "");
        if (!key || key.endsWith("/")) key += file.name;
        await api(
          "object.upload",
          {
            account_id: c.account,
            region: c.region,
            bucket: c.bucket,
            key,
            confirmed: true,
          },
          { file },
        );
        toast("文件上传完成");
        await queryResources();
      },
      "上传并确认覆盖",
    );
  },
  "object.download": async (d) => {
    const c = ctx();
    await api(
      "object.download",
      { account_id: c.account, region: c.region, bucket: c.bucket, key: d.key },
      { download: d.key.split("/").at(-1) },
    );
  },
  "object.delete": (d) => {
    const c = { ...ctx() };
    confirm(
      "删除云端文件",
      "此操作直接删除云端对象，请确认你已有需要的备份。",
      d.key,
      async (confirmed) => {
        await api("object.delete", {
          account_id: c.account,
          region: c.region,
          bucket: c.bucket,
          key: d.key,
          confirmed,
        });
        toast("文件已删除");
        await queryResources();
      },
    );
  },
  "instance.refund": async (d) => {
    const c = { ...ctx() };
    const args = {account_id:c.account,region:c.region,instance:d.id};
    const quote = await api("instance.refund.quote", args);
    let usable = true;
    modal("退订退款", "云端报价有效期 5 分钟；提交后停止服务，请先备份。",
      `<p><strong>${e(quote.name)}</strong> · ${e(quote.instance)} · ${e(c.region)}</p><p>可退金额：<strong>${e(quote.amount)} ${e(quote.currency)}</strong></p><p>当前状态：${e(quote.status)}</p><div class="notice warn">${e(quote.impact)}</div>${quote.detail ? `<p>${e(quote.detail)}</p>` : ""}`,
      async (_data, form) => {
        if (!usable) return;
        usable = false;
        try {
          const result = await api("instance.refund.submit", {...args,quote_token:quote.token,confirmed:true});
          toast("退订已提交，请到云端核对退款到账情况" + (result.order_id ? `，订单 ${result.order_id}` : ""));
          queryResources().catch(() => toast("请刷新实例列表确认状态"));
        } catch (error) {
          form.querySelector(".dialog-error").textContent = error.message;
          form.querySelector('[type="submit"]').textContent = "关闭";
          return false;
        }
      }, "确认退订退款", true);
  },
  "instance.action": (d) => {
    const c = { ...ctx() };
    confirm(
      { start: "开机", stop: "关机", reboot: "重启" }[d.operation] + "实例",
      `实例 ${d.id} · ${c.region}。操作可能产生费用或中断业务，提交后请刷新确认最终状态。`,
      d.id,
      async (confirmed) => {
        await api("instance.action", {
          account_id: c.account,
          region: c.region,
          project: c.project || "",
          instance: d.id,
          operation: d.operation,
          confirmed,
        });
        toast("请求已提交，请刷新实例状态");
        await queryResources();
      },
    );
  },
  "domain.open": async (d) => {
    ctx().domain = d.name;
    ctx().page = 1;
    await queryResources();
  },
  "dns.edit": (d) => editDns(d.index, false),
  "dns.delete": (d) => {
    const c = { ...ctx() },
      r = c.items[Number(d.index)];
    confirm(
      "删除解析记录",
      `${r.RR} / ${r.Type} / ${r.Value}`,
      r.RecordId,
      async (confirmed) => {
        await api("dns.delete", {
          account_id: c.account,
          record: r.RecordId,
          confirmed,
        });
        await queryResources();
      },
    );
  },
  "zone.open": async (d) => {
    const zone = ctx().items.find((row) => row.id === d.id);
    Object.assign(ctx(), {
      zone: d.id,
      zoneName: d.name,
      zonePlan: zone?.plan?.name || "",
      page: 1,
    });
    await queryResources();
  },
  "zone.back": async () => {
    ctx().zone = "";
    ctx().page = 1;
    await queryResources();
  },
  "cf.edit": (d) => editDns(d.index, true),
  "cf.delete": (d) => {
    const c = { ...ctx() },
      r = c.items[Number(d.index)];
    confirm(
      "删除 Cloudflare 记录",
      `${r.name} / ${r.type} / ${r.content || ""}`,
      r.id,
      async (confirmed) => {
        await api("cf.delete", {
          account_id: c.account,
          zone: c.zone,
          record: r.id,
          confirmed,
        });
        await queryResources();
      },
    );
  },
  "config.tab": (d) => {
    configTab = d.tab;
    render();
  },
  "config.select": (d) => {
    if (dirtyConfig() && !window.confirm("当前配置尚未保存，确定切换修订？"))
      return;
    configId = Number(d.id);
    render();
  },
  "config.mode": () => {
    const form = document.querySelector("#config-form");
    if (currentVersion()) {
      try {
        const content = configContent(form);
        const r = currentVersion();
        r._savedContent ??= structuredClone(r.content);
        r.content = content;
        r.mode = form.elements.mode.value;
        r.summary = form.elements.summary.value;
      } catch (error) {
        throw new Error("JSON 格式错误，请修正后再切换");
      }
    }
    editorMode = editorMode === "json" ? "form" : "json";
    render();
  },
  "config.fromtemplate": () => actions["config.new"]({ fresh: true }),
  "config.new": async (options = {}) => {
    const base = options.fresh ? null : currentVersion();
    const templateId = base?.template_id ?? activePlan()?.template_id;
    const template = state.templates.find(t => t.id === templateId);
    if (!template) throw new Error("未找到结构模板，请检查方案设置");
    const schema = template.schema;
    configId = await api("config.save", {
      plan_id: planId,
      template_id: templateId,
      ...(base ? {schema: base.schema, field_order: base.field_order} : {}),
      content: base?.content ?? schema.default ?? Object.fromEntries(
        Object.entries(schema.properties || {})
          .filter(([, field]) => Object.hasOwn(field, "default"))
          .map(([key, field]) => [key, field.default]),
      ),
      mode: base?.mode || "plain",
      summary: "新建草稿",
    });
    await refresh();
  },
  "config.clone": async (d) => {
    configId = await api("config.clone", { id: d.id });
    await refresh();
  },
  "config.delete": (d) =>
    confirm(
      "删除草稿",
      "已发布版本不会受到影响。",
      `v${currentVersion().version}`,
      async () => {
        await api("config.delete", { id: d.id });
        configId = 0;
        await refresh();
      },
    ),
  "config.preview": async (d) => {
    const preview = await api("config.preview", { id: d.id });
    modal(
      "输出预览",
      `${bytes(preview.bytes)} · SHA-256 ${preview.checksum}`,
      field(
        "preview",
        "配置输出",
        preview.payload,
        "textarea",
        'class="code" readonly',
      ),
      async () => {},
      "关闭",
    );
  },
  "config.check": async (d) => {
    await api("config.check", { id: Number(d.id) });
    toast("已保存修订通过结构与发布参数检查");
  },
  "config.publish": async (d) => {
    await api("config.check", { id: Number(d.id) });
    const plan = activePlan();
    const targets = state.targets.filter(
      (t) => t.enabled && plan?.targets.includes(t.id),
    );
    if (!targets.length) throw new Error("请在方案设置中绑定独立发布目标");
    modal(
      "发布客户端配置",
      "会上传版本文件并更新固定路径，然后校验云端内容。请先保存草稿；未保存的编辑不会发布。",
      targets
        .map((t) =>
          check("target_" + t.id, `${t.name} · ${t.bucket}/${t.key}`, true),
        )
        .join(""),
      async (data) => {
        const selected = targets
          .filter((t) => data.has("target_" + t.id))
          .map((t) => t.id);
        const results = await api("config.publish", {
          id: d.id,
          targets: selected,
        });
        await refresh();
        const failed = results.filter((r) => r.status === "failed");
        if (failed.length) {
          toast(`${failed.length} 个目标发布失败，请到发布历史查看原因`, true);
          configTab = "releases";
          render();
        } else toast("所有目标发布完成");
      },
      "确认发布",
    );
  },
  "config.retry": async (d) => {
    await api("config.retry", { id: d.id });
    toast("重试结束，请查看发布记录");
    await refresh();
  },
  "target.edit": (d) => editTarget(d.id),
  "target.test": async (d) => {
    await api("target.test", { id: d.id });
    toast("上传、读取与清理测试通过");
  },
  "target.delete": (d) => {
    const t = state.targets.find((t) => t.id === Number(d.id));
    confirm(
      "删除发布目标",
      "仅删除本地配置，不删除存储桶或云端文件。",
      t.name,
      async (confirmed) => {
        await api("target.delete", { id: t.id, confirmed });
        await refresh();
      },
    );
  },
  "target.buckets": async () => {
    const form = document.querySelector("#modal-form"),
      data = Object.fromEntries(new FormData(form));
    const box = dialog.querySelector("#target-buckets");
    box.textContent = "正在读取账号下的 Bucket…";
    const items = [];
    let warning = "";
    let marker = "";
    const seen = new Set();
    try {
      do {
        if (seen.has(marker) || seen.size >= 100) throw new Error("Bucket 分页异常，请到对象存储中查询");
        seen.add(marker);
        const page = await api("buckets", {account_id:data.account_id,region:data.region,marker});
        if (!form.isConnected || form.elements.account_id.value !== data.account_id || form.elements.region.value !== data.region) return;
        warning = page.warning || warning;
        items.push(...page.items);
        marker = page.next || "";
      } while (marker);
    } catch (error) {box.textContent = "读取失败：" + error.message; return;}
    const result = {items};
    if (!items.length) {box.textContent = (warning ? warning + "；" : "") + "当前账号可访问范围内没有 Bucket。UCloud 默认查询默认项目，请检查账号权限与项目。"; return;}
    box.innerHTML = (warning ? `<p class="help">${e(warning)}</p>` : "") + select("picked_bucket", "选择已有 Bucket", [
      { value: "", label: "请选择" },
      ...result.items.map((r) => ({
        value: r.name,
        label: r.name + " · " + r.region,
      })),
    ]);
    box.querySelector("select").onchange = (event) => {
      const chosen = result.items.find((r) => r.name === event.target.value);
      if (chosen) {
        form.elements.bucket.value = chosen.name;
        form.elements.region.value = chosen.region;
        form.elements.url.value = "";
      }
    };
  },
  "backup.local": async (d) => {
    await api(
      "backup.local",
      { name: d.name },
      { download: d.name.replace(/\.php$/, ".json") },
    );
  },
  backup: async () => {
    await api(
      "backup",
      {},
      {
        download:
          "cloud-desk-backup-" +
          new Date().toISOString().slice(0, 10) +
          ".json",
      },
    );
  },
  restore: () =>
    modal(
      "恢复完整备份",
      "将覆盖当前云账号、配置和发布记录，保留当前管理员登录信息。系统会先检查备份，并自动保存恢复前快照；失败时停止恢复。",
      field("file", "备份文件", "", "file", 'required accept=".json"'),
      async (data, form) => {
        await api(
          "restore",
          { confirmed: true },
          { file: form.querySelector("[type=file]").files[0] },
        );
        notifications.reset();
        certificates.reset();
        toast("备份已恢复");
        await refresh();
      },
      "覆盖并恢复",
      true,
    ),
  "import.v1": () =>
    modal(
      "导入旧版数据",
      "选择旧项目 _app/storage/app/private/state.json，并填写 _app/.env 中的 APP_KEY。请在未添加云账号的新安装中导入。",
      field("file", "旧版 state.json", "", "file", 'required accept=".json"') +
        field(
          "legacy_key",
          "旧版 APP_KEY",
          "",
          "password",
          'required autocomplete="off"',
        ),
      async (data, form) => {
        const result = await api(
          "import.v1",
          {
            legacy_key: data.get("legacy_key"),
            confirmed: true,
          },
          { file: form.querySelector("[type=file]").files[0] },
        );
        toast(
          `已导入 ${result.accounts} 个账号、${result.targets} 个目标、${result.versions} 个版本`,
        );
        await refresh();
      },
      "导入数据",
    ),
};
function schemaDefaults(value, schema) {
  if (
    schema.type === "object" &&
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
  ) {
    const out = structuredClone(value);
    for (const [k, spec] of Object.entries(schema.properties || {})) {
      if (!Object.hasOwn(out, k)) {
        if (Object.hasOwn(spec, "default"))
          Object.defineProperty(out, k, {
            value: structuredClone(spec.default),
            enumerable: true,
            writable: true,
            configurable: true,
          });
      } else out[k] = schemaDefaults(out[k], spec);
    }
    return out;
  }
  if (schema.type === "array" && Array.isArray(value))
    return value.map((item) => schemaDefaults(item, schema.items || {}));
  return value;
}
function removeParameter(content, path) {
  const parts = path.split(".");
  let node = content;
  for (const key of parts.slice(0, -1)) {
    if (!node || typeof node !== "object" || !Object.hasOwn(node, key)) return;
    node = node[key];
  }
  if (node && typeof node === "object") delete node[parts.at(-1)];
}
function localDiff(a, b, path = "$") {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (
    a &&
    b &&
    typeof a === "object" &&
    typeof b === "object" &&
    !Array.isArray(a) &&
    !Array.isArray(b)
  )
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) =>
      !Object.hasOwn(a, k)
        ? [{ path: path + "." + k, kind: "新增", after: b[k] }]
        : !Object.hasOwn(b, k)
          ? [{ path: path + "." + k, kind: "删除", before: a[k] }]
          : localDiff(a[k], b[k], path + "." + k),
    );
  return [{ path, kind: "修改", before: a, after: b }];
}
function captureTree() {
  const r = currentVersion(),
    form = document.querySelector("#config-form");
  const content = configContent(form);
  r._savedContent ??= structuredClone(r.content);
  r._savedSchema ??= structuredClone(r.schema);
  r._savedOrder ??= structuredClone(r.field_order || {});
  r._savedMode ??= r.mode;
  r._savedSummary ??= r.summary || "";
  r._uiDirty = true;
  r.content = content;
  r.mode = form.elements.mode.value;
  r.summary = form.elements.summary.value;
  return r;
}
Object.assign(actions, gtm.actions, notifications.actions, certificates.actions);
Object.assign(actions, {
  "page.top": () => window.scrollTo({top:0,behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"}),
  "tree.expand": d => {
    document.querySelectorAll("#config-form details[data-tree-path]").forEach(node => {node.open = d.open === "true";});
    rememberConfigExpansion();
  },
  "tree.remove": (d) => {
    const path = JSON.parse(d.path);
    if (
      !window.confirm(
        "彻底删除「" +
          path.join(" / ") +
          "」及其子项和当前修订的字段定义？必填约束也会移除。保存后生效，其他方案、共享模板和历史修订不受影响。",
      )
    )
      return;
    deleteParameter(captureTree(), path);
    render();
  },
  "tree.title": (d) => {
    const r = captureTree(), path = JSON.parse(d.path);
    let spec = r.schema || {}, value = r.content;
    for (const key of path) {
      spec = (Array.isArray(value) ? spec.items : spec.properties?.[key]) || {};
      value = value[key];
    }
    modal("修改显示名称", `参数名称：${path.at(-1)}。仅改变面板显示，保存修订后生效。`,
      field("title", "显示名称（可选）", spec.title || "", "text", "maxlength=100"),
      async data => {setParameterTitle(r, path, data.get("title")); render();});
  },
  "tree.move": (d) => {
    moveParameter(captureTree(), JSON.parse(d.path), Number(d.index));
    render();
  },
  "tree.add": (d) => {
    const r = captureTree(),
      path = JSON.parse(d.path);
    let parent = r.content,
      spec = r.schema || {};
    for (const key of path) {
      spec = Array.isArray(parent)
        ? spec.items || {}
        : spec.properties?.[key] || {};
      parent = parent[key];
    }
    const known = d.key !== undefined ? spec.properties?.[d.key] : null;
    const fixed =
      known || (Array.isArray(parent) && spec.items?.type ? spec.items : null);
    const getSpec = (type) => fixed || { type: type || "string" };
    modal(
      "添加参数",
      "填写参数值后添加；参数组和列表创建后可继续逐项填写。",
      (Array.isArray(parent) ? "" : field("title", "显示名称（可选，如：显示数量）", known?.title || "", "text", "maxlength=100")) +
      (Array.isArray(parent)
        ? ""
        : known
          ? `<p>参数：${e(known.title || d.key)}（${e(d.key)}）</p>`
          : field("key", "参数名称", "", "text", "required")) +
        (fixed
          ? ""
          : select(
              "type",
              "参数类型",
              [
                "string",
                "number",
                "integer",
                "boolean",
                "object",
                "array",
                "null",
              ].map((value) => ({
                value,
                label: {
                  string: "文本",
                  number: "数字",
                  integer: "整数",
                  boolean: "开关",
                  object: "参数组",
                  array: "列表",
                  null: "空值",
                }[value],
              })),
              "string",
            )) +
        `<div id="parameter-value">${parameterInput(getSpec())}</div>`,
      async (data) => {
        const key = Array.isArray(parent)
          ? String(parent.length)
          : (d.key ?? String(data.get("key")).trim());
        if (!key) throw new Error("请填写参数名称");
        if (Object.hasOwn(parent, key))
          throw new Error("参数已存在，请直接编辑");
        if (
          !Array.isArray(parent) &&
          !known &&
          spec.additionalProperties === false
        )
          throw new Error("当前结构禁止额外参数，请先升级结构模板");
        Object.defineProperty(parent, key, {
          value: parameterValue(data, getSpec(data.get("type"))),
          enumerable: true,
          writable: true,
          configurable: true,
        });
        if (!Array.isArray(parent)) setParameterTitle(r, [...path, key], data.get("title"));
        render();
      },
    );
    document
      .querySelector('#modal-form select[name="type"]')
      ?.addEventListener("change", (event) => {
        document.querySelector("#parameter-value").innerHTML = parameterInput(
          getSpec(event.target.value),
        );
      });
  },
  "config.localdiff": () => {
    const r = currentVersion();
    showJson(
      "尚未保存的参数变化",
      localDiff(
        r._savedContent || r.content,
        configContent(document.querySelector("#config-form")),
      ),
    );
  },
  "plan.edit": (d) => {
    const p = state.plans.find((p) => p.id === Number(d.id)),
      source = currentVersion();
    let migration = null;
    modal(
      p ? "编辑配置方案" : "创建配置方案",
      "不同客户端结构使用独立方案与对象路径。模板仅用于新草稿，不会修改已有修订。",
      field("name", "方案名称", p?.name || "", "text", "required") +
        (!p ? select("creation", "创建方式", [
          {value:"template",label:"从结构模板创建"},
          ...(source ? [{value:"copy",label:`复制当前已保存修订 r${source.revision}`},{value:"migrate",label:"迁移已有配置到新结构"}] : []),
        ], "template") + `<p id="plan-source-help" class="help">使用所选模板的默认值创建第一份草稿。</p>` : "") +
        field(
          "clients",
          "适用客户端版本",
          p?.clients || "",
          "text",
          'placeholder="例如 1.x / >=2.0"',
        ) +
        `<div id="plan-template-field">` + select(
          "template_id",
          p ? "按模板新建草稿时使用的结构模板" : "结构模板",
          state.templates.map((t) => ({ value: t.id, label: t.name })),
          p?.template_id ||
            state.templates.find((t) => t.builtin === "fastcat-oss-v1")?.id ||
            source?.template_id,
        ) + `</div>` + (!p ? `<div id="migration-options" hidden>${select("source_revision", "值来源（已保存修订）", state.versions.map(v=>({value:v.id,label:(state.plans.find(p=>p.id===v.plan_id)?.name || "方案") + ` · r${v.revision}`})), source?.id)}${check("keep_old", "保留旧版独有字段（目标结构禁止时仍移除）", true)}<p class="help">同路径同类型沿用旧值；数组保留顺序并逐项适配新结构，不按序号混合两个版本的值。字段改名需在下一步手动核对迁移。</p></div><div id="migration-preview"></div>` : "") +
        state.targets
          .map((t) =>
            check(
              "target_" + t.id,
              t.name + " · " + t.bucket + "/" + t.key,
              p?.targets.includes(t.id),
            ),
          )
          .join(""),
      async (data, form) => {
        if (!p && data.get("creation") === "migrate" && !migration) {
          const original=state.versions.find(v=>v.id===Number(data.get("source_revision")));
          const template=state.templates.find(t=>t.id===Number(data.get("template_id")));
          migration=migrateConfig(original.content,template.schema,data.has("keep_old"));
          form.querySelector("#migration-preview").innerHTML=panel("迁移结果：请核对冲突、新增与移除字段",table(["字段路径","处理"],migration.changes.map(c=>[e(c.path),e(c.kind)]))+field("migration_content","迁移后的配置（可修正类型冲突、改名或移动字段）",JSON.stringify(migration.content,null,2),"textarea",'class="code" required'));
          form.querySelector('[type="submit"]').textContent="确认迁移并创建草稿";
          for(const name of ["creation","template_id","source_revision","keep_old"]) form.elements[name].disabled=true;
          migration.template=template.id; migration.mode=original.mode;
          return false;
        }
        if (migration) {
          const content=JSON.parse(data.get("migration_content"));
          if (!content || Array.isArray(content) || typeof content!=="object") throw new Error("迁移结果必须为 JSON 对象");
          migration.content=content;
        }
        planId = await api("plan.save", {
          id: p?.id || 0,
          name: data.get("name"),
          clients: data.get("clients"),
          template_id: migration?.template || (!p && data.get("creation") === "copy" ? source.template_id : Number(data.get("template_id"))),
          targets: state.targets
            .filter((t) => data.has("target_" + t.id))
            .map((t) => t.id),
        });
        if (!p) {
          try {
            if (migration) configId = await api("config.save",{plan_id:planId,template_id:migration.template,content:migration.content,mode:migration.mode,summary:"迁移旧值到新结构"});
            else if (data.get("creation") === "copy") configId = await api("config.clone", {id:source.id,plan_id:planId});
            else {
              const template = state.templates.find(t => t.id === Number(data.get("template_id")));
              const content = structuredClone(template.schema.default || Object.fromEntries(Object.entries(template.schema.properties || {}).filter(([,v]) => Object.hasOwn(v,"default")).map(([k,v]) => [k,v.default])));
              configId = await api("config.save", {plan_id:planId,template_id:template.id,content,mode:"plain",summary:"从结构模板创建"});
            }
          } catch (error) {
            await refresh();
            throw new Error("方案已创建，但首份草稿创建失败，请关闭窗口后在该方案中重试：" + error.message);
          }
        }
        await refresh();
      },
    );
    if (!p) {
      const form = document.querySelector("#modal-form");
      form.elements.creation.addEventListener("change", () => {
        const copy = form.elements.creation.value === "copy";
        form.querySelector("#migration-options").hidden = form.elements.creation.value !== "migrate";
        form.querySelector("#plan-template-field").hidden = copy;
        form.querySelector("#plan-source-help").textContent = copy
          ? "复制当前已保存修订的配置值、字段结构和显示名称。未保存修改不会复制；以后按模板新建时默认沿用原模板。"
          : "使用所选模板的默认值创建第一份草稿。";
      });
    }
  },
  "template.delete": (d) => {
    const t = state.templates.find((t) => t.id === Number(d.id));
    const plans = state.plans.filter((p) => p.template_id === t.id),
      versions = state.versions.filter((v) => v.template_id === t.id);
    if (plans.length || versions.length) {
      throw new Error(
        `模板被 ${plans.length} 个方案、${versions.length} 个修订引用。${plans.length ? "请先在方案设置更换默认模板。" : ""}${versions.length ? "修订仍保留引用，暂不能删除该模板。" : ""}`,
      );
    }
    confirm(
      "删除结构模板",
      "删除未使用的模板，保存过的方案及修订不受影响。",
      t.name,
      async (confirmed) => {
        await api("template.delete", { id: t.id, confirmed });
        await refresh();
        toast("模板已删除");
      },
    );
  },
  "template.edit": (d) => {
    const t = state.templates.find((t) => t.id === Number(d.id));
    modal(
      "创建结构模板版本",
      "保存会创建新模板，不会修改旧结构。支持 type、properties、required、enum、items、minimum、minLength 与 additionalProperties。",
      field(
        "name",
        "模板名称",
        t ? t.name + "（新版）" : "",
        "text",
        "required",
      ) +
        field(
          "schema",
          "结构 JSON",
          JSON.stringify(
            t?.schema || {
              type: "object",
              properties: {},
              additionalProperties: true,
            },
            null,
            2,
          ),
          "textarea",
          'class="code" required',
        ),
      async (data) => {
        await api("template.save", {
          name: data.get("name"),
          schema: JSON.parse(data.get("schema")),
        });
        await refresh();
      },
    );
  },
  "schema.add": (d) => {
    const r = currentVersion();
    r._savedContent ??= structuredClone(r.content);
    r.content = configContent(document.querySelector("#config-form"));
    const spec = r.schema.properties[d.key] || {};
    const defaults = {
      object: {},
      array: [],
      boolean: false,
      integer: 0,
      number: 0,
      null: null,
      string: "",
    };
    const value = Object.hasOwn(spec, "default")
      ? structuredClone(spec.default)
      : Object.hasOwn(defaults, spec.type)
        ? defaults[spec.type]
        : "";
    Object.defineProperty(r.content, d.key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
    render();
  },
  "schema.remove": (d) => {
    const r = currentVersion();
    r._savedContent ??= structuredClone(r.content);
    r.content = configContent(document.querySelector("#config-form"));
    delete r.content[d.key];
    render();
  },
  "schema.upgrade": () => {
    const r = currentVersion(),
      before = configContent(document.querySelector("#config-form"));
    modal(
      "显式升级结构",
      "仅在确认后切换结构。默认保留未知和旧参数；要删除的参数必须手工列出。升级内容保存后才生效。",
      select(
        "template_id",
        "目标结构",
        state.templates.map((t) => ({ value: t.id, label: t.name })),
        activePlan().template_id,
      ) +
        field(
          "remove",
          "明确删除的参数路径（每行一个，如 contact.old_key）",
          "",
          "textarea",
        ),
      async (data) => {
        const t = state.templates.find(
            (t) => t.id === Number(data.get("template_id")),
          ),
          after = schemaDefaults(before, t.schema);
        for (const key of String(data.get("remove"))
          .split(/\r?\n/)
          .map((k) => k.trim())
          .filter(Boolean))
          removeParameter(after, key);
        setTimeout(
          () =>
            modal(
              "确认结构升级差异",
              "只更改编辑内容；确认后仍需保存修订，历史记录不会被修改。",
              field(
                "diff",
                "本次变化",
                JSON.stringify(localDiff(before, after), null, 2),
                "textarea",
                'class="code" readonly',
              ),
              async () => {
                r._savedContent ??= structuredClone(r.content);
                r.content = after;
                r.schema = structuredClone(t.schema);
                r.template_id = t.id;
                render();
                toast("结构已切换，请保存修订");
              },
              "确认应用",
            ),
          0,
        );
      },
      "确认升级",
    );
  },
  "config.diff": (d) => {
    const r = currentVersion(),
      versions = state.versions.filter(
        (v) => v.plan_id === r.plan_id && v.id !== r.id,
      );
    if (!versions.length) throw new Error("当前方案还没有其他修订");
    modal(
      "修订差异",
      "对比已保存修订，不包含尚未保存的编辑。",
      select(
        "from",
        "基准修订",
        versions.map((v) => ({
          value: v.id,
          label: "r" + v.revision + " · " + v.summary,
        })),
        r.parent_id || versions.at(-1).id,
      ),
      async (data) => {
        const differences = await api("config.diff", {
          id: d.id,
          from: Number(data.get("from")),
        });
        setTimeout(() => showJson("参数差异", differences), 0);
      },
      "查看差异",
    );
  },
  "config.savepush": async () => {
    const id = await saveCurrentConfig();
    await actions["config.publish"]({ id });
  },
  "config.rollback": (d) =>
    confirm(
      "回滚并推送",
      "创建与所选历史修订内容一致的新修订，重新推送到该方案当前绑定的全部目标。",
      "r" + currentVersion().revision,
      async () => {
        const targets = activePlan().targets;
        if (!targets.length) throw new Error("请先绑定发布目标");
        configId = await api("config.clone", { id: d.id });
        const results = await api("config.publish", { id: configId, targets });
        await refresh();
        toast(
          results.some((r) => r.status === "failed")
            ? "部分目标回滚失败，请查看发布历史"
            : "回滚推送完成",
          results.some((r) => r.status === "failed"),
        );
      },
    ),
});
document.addEventListener("click", async (event) => {
  const node = event.target.closest("[data-action]");
  if (!node) return;
  const handler = actions[node.dataset.action];
  if (!handler) return;
  node.disabled = true;
  try {
    await handler(node.dataset);
  } catch (error) {
    toast(error.message, true);
  } finally {
    node.disabled = false;
  }
});
document.addEventListener("change", async (event) => {
  if (event.target.name === "account_id" && event.target.form?.querySelector("#target-buckets")) {
    const form=event.target.form;
    form.elements.region.value=account(event.target.value)?.provider === "ucloud" ? "cn-bj" : defaults[account(event.target.value)?.provider] || "cn-hangzhou";
    form.elements.bucket.value="";
    form.querySelector("#target-buckets").textContent="";
  }
  if (event.target.id === "plan-picker") {
    if (dirtyConfig() && !window.confirm("当前配置尚未保存，确定切换方案？")) {
      event.target.value = String(planId);
      return;
    }
    planId = Number(event.target.value);
    configId = 0;
    render();
    return;
  }
  if (
    event.target.closest("#resource-form") &&
    event.target.name === "account_id"
  ) {
    const c = ctx(),
      a = account(event.target.value);
    c.account = event.target.value;
    c.items = [];
    c.page = 1;
    c.bucket = "";
    c.zone = "";
    c.domain = "";
    c.domainChoices = [];
    c.domainChoicesComplete = false;
    c.domainChoicesAccount = "";
    c.zoneName = "";
    c.zonePlan = "";
    c.region =
      route === "storage" && a?.provider === "ucloud"
        ? "cn-bj"
        : defaults[a?.provider] || "cn-hangzhou";
    const region = event.target.form.elements.region;
    if (region) region.value = c.region;
    const bucket = event.target.form.elements.bucket;
    if (bucket) bucket.value = "";
    if (["dns", "cloudflare", "servers"].includes(route)) {
      render();
      await queryResources();
    }
  }
  if (route === "servers" && event.target.matches("#resource-form select[name=region]")) {
    const c = ctx();
    c.region = event.target.value;
    c.page = 1;
    c.items = [];
    c.total = 0;
    render();
    await queryResources();
  }
  if (
    event.target.closest("#resource-form") &&
    ["domain", "zone"].includes(event.target.name) &&
    ["dns", "cloudflare"].includes(route)
  ) {
    const c = ctx();
    c.page = 1;
    if (route === "dns") c.domain = event.target.value;
    else {
      const selected = c.domainChoices?.find(
        (row) => row.value === event.target.value,
      );
      c.zone = event.target.value;
      c.zoneName = selected?.label || "";
      c.zonePlan = selected?.plan || "";
    }
    c.items = [];
    render();
    await queryResources();
  }
});
document.addEventListener("submit", async (event) => {
  const form = event.target,
    formId = form.getAttribute("id");
  if (
    ![
      "resource-form",
      "prefix-form",
      "config-form",
      "config-security",
      "password-form",
    ].includes(formId)
  )
    return;
  event.preventDefault();
  const submit = event.submitter;
  if (submit) submit.disabled = true;
  try {
    const data = Object.fromEntries(new FormData(form));
    if (formId === "resource-form") {
      if (route === "gtm" && !gtm.leave()) return;
      const c = ctx();
      if (route === "gtm" && String(c.account) !== String(data.account_id)) {
        delete c.gtmCatalog;
        delete c.gtmOptions;
        c.gtmDetail = null;
        c.gtmHistory = [];
      }
      Object.assign(c, {
        account: data.account_id,
        region: data.region || c.region,
        project: data.project || "",
        page: 1,
      });
      if (route === "storage") {
        c.bucket = data.bucket || "";
        c.prefix = "";
        c.marker = "";
        c.history = [];
      }
      if (route === "dns") c.domain = data.domain || "";
      if (route === "cloudflare" && data.zone) {
        const selected = c.domainChoices?.find(
          (row) => row.value === data.zone,
        );
        c.zone = data.zone;
        c.zoneName = selected?.label || c.zoneName;
        c.zonePlan = selected?.plan || "";
      }
      await queryResources();
    } else if (formId === "prefix-form") {
      Object.assign(ctx(), { prefix: data.prefix, marker: "", history: [] });
      await queryResources();
    } else if (formId === "config-form") {
      await saveCurrentConfig();
      toast("修订已保存，历史发布内容保持不变");
    } else if (formId === "config-security") {
      await api("config.settings", {
        xor_key: data.xor_key,
        generate_signing: data.generate_signing === "on",
      });
      toast("加密设置已保存");
      await refresh();
    } else {
      await api("password", data);
      toast("密码已修改，请重新登录");
      boot = await api("boot");
      auth();
    }
  } catch (error) {
    toast(error.message, true);
  } finally {
    if (submit) submit.disabled = false;
  }
});
window.addEventListener("hashchange", () => {
  if (route === "gtm" && location.hash !== "#/gtm" && !gtm.leave()) {
    history.replaceState(null, "", "#/gtm");
    return;
  }
  if (boot.authenticated) render();
});
async function start() {
  try {
    boot = await api("boot");
    if (boot.authenticated) await refresh();
    else auth();
  } catch (error) {
    root.innerHTML = `<div class="boot"><span class="brand-mark">C</span><h2>暂时无法打开工作台</h2><p>${e(error.message)}</p><p>请确认使用 PHP 8.2+，并允许网站用户写入 _core/data。</p>${button("重试", "reload", {}, "primary")}</div>`;
    actions.reload = start;
  }
}
start();

let draggedConfigPath = null;
document.addEventListener("dragstart", (event) => {
  const handle = event.target.closest("[data-drag-path]");
  if (!handle) return;
  draggedConfigPath = JSON.parse(handle.dataset.dragPath);
  event.dataTransfer.setData("text/plain", handle.dataset.dragPath);
  event.dataTransfer.effectAllowed = "move";
});
document.addEventListener("dragover", (event) => {
  const target = event.target.closest("[data-tree-path]");
  if (!target || !draggedConfigPath) return;
  const path = JSON.parse(target.dataset.treePath);
  if (
    JSON.stringify(path.slice(0, -1)) ===
    JSON.stringify(draggedConfigPath.slice(0, -1))
  )
    event.preventDefault();
});
document.addEventListener("drop", (event) => {
  const target = event.target.closest("[data-tree-path]");
  if (!target || !draggedConfigPath) return;
  const path = JSON.parse(target.dataset.treePath),
    from = draggedConfigPath;
  draggedConfigPath = null;
  if (JSON.stringify(path.slice(0, -1)) !== JSON.stringify(from.slice(0, -1)))
    return;
  event.preventDefault();
  const r = captureTree(),
    parentPath = path.slice(0, -1),
    parent = atPath(r.content, parentPath);
  let schema = r.schema;
  let cursor = r.content;
  for (const key of parentPath) {
    schema = Array.isArray(cursor) ? schema?.items : schema?.properties?.[key];
    cursor = cursor[key];
  }
  const keys = Array.isArray(parent)
    ? Object.keys(parent)
    : orderedKeys(parent, schema, r.field_order, parentPath);
  moveParameter(r, from, keys.indexOf(path.at(-1)));
  render();
});
document.addEventListener("dragend", () => {
  draggedConfigPath = null;
});

document.addEventListener("input", event => {
  if (event.target.id !== "account-search") return;
  accountSearch=event.target.value;
  const term=accountSearch.trim().toLocaleLowerCase();
  let visible=0;
  document.querySelectorAll(".account-card[data-account-search]").forEach(card=>{
    card.hidden=!card.dataset.accountSearch.includes(term);
    if (!card.hidden) visible++;
  });
  const empty=document.querySelector("#account-search-empty");
  if (empty) empty.hidden=visible>0;
});

document.addEventListener("input", event => {
  if (!event.target.closest("#config-form")) return;
  const revision = currentVersion();
  if (revision) revision._uiDirty = true;
  const indicator = document.querySelector(".config-dirty");
  if (indicator) indicator.textContent = "有未保存修改";
});
