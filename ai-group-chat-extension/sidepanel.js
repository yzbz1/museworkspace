"use strict";

/* AI 群聊 —— 侧边栏逻辑
 * 群聊回复模式（设置里可选，默认「被 @ 再答复」）：@某个人只叫他，
 * @所有人全员回，不 @ 只发消息没人回；也可切「默认全员答复」或「全员静默」。
 * 多人回复默认依次进行，后答的成员看得到先答者的回答，避免重复。
 * 群里消息可以引用回复（悬停气泡点「引用」），再 @ 某个人问他。
 * 配置以网关为单位（参考 DeepSeek Harness 的设置方式）：一个网关配一次
 * Base URL + 密钥，下面挂多个模型（「获取可用模型」从接口拉，隐藏模型可
 * 手动添加名称）；群成员按模型拉，每个成员对应某个网关下的一个模型。
 * 「引用页面 / 引用选中」：点按钮时才读取当前标签页，内容随消息发给网关。
 * 密钥只存 chrome.storage.local。
 */

// ---------- 内置提供商（dsh 式预设） ----------
var PRESETS = [
  { id: "deepseek", name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1",
    note: "填 DeepSeek 开放平台的 API 密钥，再点「获取可用模型」拉模型列表（常用 deepseek-chat）。" },
  { id: "kimi", name: "Kimi（Moonshot）", baseUrl: "https://api.moonshot.cn/v1",
    note: "填 Moonshot 开放平台的 API 密钥，再点「获取可用模型」拉模型列表。" },
  { id: "zhipu", name: "智谱 GLM", baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    note: "填智谱开放平台的 API 密钥；glm-4-flash 有免费额度。" },
  { id: "qwen", name: "通义千问（百炼）", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    note: "填阿里云百炼的 API 密钥，再点「获取可用模型」拉模型列表。" },
  { id: "openrouter", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1",
    note: "填 OpenRouter 的 API 密钥；带 :free 后缀的是免费模型。" },
  { id: "pollinations", name: "Pollinations（免 key）", baseUrl: "https://text.pollinations.ai/openai",
    note: "免费接口，不用注册、不用密钥（密钥栏留空或随便填）。匿名限流：45 秒一条、每天 100 条，回复可能慢。" },
  { id: "gemini", name: "Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    note: "填 Google AI Studio 的 API 密钥，再点「获取可用模型」拉模型列表。" },
  { id: "siliconflow", name: "硅基流动", baseUrl: "https://api.siliconflow.cn/v1",
    note: "填硅基流动的 API 密钥，再点「获取可用模型」拉模型列表。" }
];

function presetById(id) {
  for (var i = 0; i < PRESETS.length; i++) if (PRESETS[i].id === id) return PRESETS[i];
  return null;
}

var MEMBER_COLORS = ["#4f7cff", "#7c5cd6", "#0ea47a", "#f2762e", "#e5488c", "#3859ff", "#b7791f", "#0891b2"];
var MEMBER_EMOJIS = ["🤖", "🦊", "🐼", "🦉", "🐯", "🦄", "🐙", "🦁"];

function uid(prefix) {
  return (prefix || "m") + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

// ---------- 纯逻辑：模型列表合并 / 手动添加 ----------
// models: [{id, source:"fetched"|"manual"}]，按模型名去重。

function mergeFetchedModels(existing, fetchedIds) {
  var out = (existing || []).map(function (m) { return { id: m.id, source: m.source }; });
  var byId = {};
  out.forEach(function (m) { byId[m.id] = m; });
  var added = 0;
  (fetchedIds || []).forEach(function (raw) {
    var id = String(raw || "").trim();
    if (!id) return;
    if (byId[id]) {
      byId[id].source = "fetched"; // 接口里能拉到了，就不再算隐藏模型
    } else {
      var entry = { id: id, source: "fetched" };
      out.push(entry);
      byId[id] = entry;
      added++;
    }
  });
  return { models: out, added: added };
}

function addManualModel(existing, rawName) {
  var id = String(rawName || "").trim();
  var out = (existing || []).map(function (m) { return { id: m.id, source: m.source }; });
  if (!id) return { models: out, added: false, id: "" };
  for (var i = 0; i < out.length; i++) {
    if (out[i].id === id) return { models: out, added: false, id: id };
  }
  out.push({ id: id, source: "manual" });
  return { models: out, added: true, id: id };
}

// ---------- 纯逻辑：按模型创建成员 ----------
function uniqueMemberName(base, existingNames) {
  var name = String(base || "新成员").trim() || "新成员";
  if (name === "所有人" || name === "群主") name = name + "（模型）";
  if (name.length > 24) name = name.slice(0, 24);
  if (existingNames.indexOf(name) === -1) return name;
  for (var i = 2; ; i++) {
    var suffix = " " + i;
    var candidate = name.slice(0, 24 - suffix.length) + suffix;
    if (existingNames.indexOf(candidate) === -1) return candidate;
  }
}

function memberFromModel(gateway, modelId, existingMembers) {
  var names = (existingMembers || []).map(function (m) { return m.name; });
  var idx = (existingMembers || []).length;
  return {
    id: uid("m"),
    name: uniqueMemberName(modelId, names),
    avatar: MEMBER_EMOJIS[idx % MEMBER_EMOJIS.length],
    color: MEMBER_COLORS[idx % MEMBER_COLORS.length],
    persona: "你是 " + modelId + "，回答简洁有条理，接到问题就答，不空谈。",
    gatewayId: gateway.id,
    model: modelId,
    temperature: 0.7,
    enabled: true
  };
}

// ---------- 纯逻辑：@ 解析与回复模式 ----------
// 回复模式 replyMode：
//   "mention" 被 @ 再答复（默认）：@某人只叫他，@所有人全员回，不 @ 没人回
//   "all"     默认全员答复：不 @ 或 @所有人全员回，@某人只叫他
//   "silent"  全员静默：谁都不回（只发消息，不触发网关请求）
// 多人回复 multiReply："sequential" 依次回复（默认）/ "parallel" 并行回复
function defaultChatSettings() {
  return { replyMode: "mention", multiReply: "sequential" };
}

function normalizeChatSettings(raw) {
  var out = defaultChatSettings();
  if (raw && typeof raw === "object") {
    if (["mention", "all", "silent"].indexOf(raw.replyMode) !== -1) {
      out.replyMode = raw.replyMode;
    }
    if (["sequential", "parallel"].indexOf(raw.multiReply) !== -1) {
      out.multiReply = raw.multiReply;
    }
  }
  return out;
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// 解析文本里的 @：all 是否 @所有人；targets 被 @ 的启用成员（按成员列表顺序）。
// 名字后面必须跟空白/标点/结尾，避免 @AI助手 误触发成员「AI」、邮箱误触发。
function parseMentions(text, memberList) {
  var enabled = (memberList || []).filter(function (m) { return m.enabled; });
  var all = /@所有人(?=[\s，。！？、:：]|$)/.test(text);
  var targets = enabled.filter(function (m) {
    var re = new RegExp("@" + escapeRegExp(m.name) + "(?=[\\s，。！？、:：]|$)");
    return re.test(text);
  });
  return { all: all, targets: targets, enabled: enabled };
}

// 被 @ 到但未启用的成员（用于给用户一个提示，而不是默默没人回）
function findDisabledMention(text, memberList) {
  var disabled = (memberList || []).filter(function (m) { return !m.enabled; });
  for (var i = 0; i < disabled.length; i++) {
    var re = new RegExp("@" + escapeRegExp(disabled[i].name) + "(?=[\\s，。！？、:：]|$)");
    if (re.test(text)) return disabled[i];
  }
  return null;
}

// 决定这条消息由谁回复。返回 {targets, reason}，
// reason: "all" | "mention" | "no-mention" | "silent"
function resolveReplyTargets(text, memberList, settings) {
  var mode = normalizeChatSettings(settings).replyMode;
  var parsed = parseMentions(text, memberList);
  if (mode === "silent") return { targets: [], reason: "silent" };
  if (parsed.all) return { targets: parsed.enabled, reason: "all" };
  if (parsed.targets.length) return { targets: parsed.targets, reason: "mention" };
  if (mode === "all") return { targets: parsed.enabled, reason: "all" };
  return { targets: [], reason: "no-mention" };
}

// 旧行为（不 @ 全员回），保留给兼容与测试对照
function parseTargetMembers(text, memberList) {
  return resolveReplyTargets(text, memberList, { replyMode: "all" }).targets;
}

// ---------- 纯逻辑：防重复的系统指令 ----------
var ANTI_REPEAT_GENERAL =
  "回答前先看群聊记录里有没有其他成员答过同样的问题，答过就不要原样重复，只补充遗漏或纠正错误。";

function sequentialInstruction(priorReplyNames) {
  var names = (priorReplyNames || []).filter(Boolean);
  if (!names.length) return "";
  return "群里已有成员（" + names.join("、") + "）回答了这个问题，先看他们的回答，" +
    "不要重复相同内容；只补充遗漏、纠正错误或给出不同看法；" +
    "如果已经答得很完整，可以简短表示认同并只补一点。";
}

// member: 当前成员；allMembers: 全部成员；priorReplyNames: 本轮先答成员名字（依次回复时）
function buildSystemPrompt(member, allMembers, priorReplyNames) {
  var others = (allMembers || [])
    .filter(function (m) { return m.id !== member.id; })
    .map(function (m) { return m.name; });
  var system =
    (member.persona || "你是一个乐于助人的 AI 助手。") +
    "\n\n你正在一个 AI 群聊里，群主是用户" +
    (others.length ? "，其他成员有：" + others.join("、") : "") +
    "。请以你自己的身份（" + member.name + "）简洁回复，不要扮演其他成员，不要加名字前缀，直接说内容。" +
    "\n" + ANTI_REPEAT_GENERAL;
  var seq = sequentialInstruction(priorReplyNames);
  if (seq) system += "\n" + seq;
  return system;
}

// ---------- 纯逻辑：引用当前页面 / 选中文字 ----------
var PAGE_TEXT_LIMIT = 12000;

// 清理页面文字：统一换行、压掉多余空白和空行，超长截断并标记。
function cleanPageText(raw, limit) {
  var cap = typeof limit === "number" && limit > 0 ? limit : PAGE_TEXT_LIMIT;
  var text = String(raw == null ? "" : raw)
    .replace(/\r\n?/g, "\n")
    .replace(/[\t\u00a0\u3000]+/g, " ")
    .replace(/ +/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  var truncated = false;
  if (text.length > cap) {
    text = text.slice(0, cap);
    truncated = true;
  }
  return { text: text, truncated: truncated };
}

// 判断页面能不能被插件读取：ok 可读；system/store/pdf/file 读不了；unknown 地址未知。
function classifyPageUrl(url) {
  var u = String(url || "").trim();
  if (!u) return "unknown";
  var lower = u.toLowerCase();
  if (lower.indexOf("file:") === 0) return "file";
  if (/^(chrome|edge|about|chrome-extension|moz-extension|view-source|devtools|chrome-search|chrome-untrusted|data|javascript|blob):/.test(lower)) {
    return "system";
  }
  var parsed;
  try {
    parsed = new URL(u);
  } catch (e) {
    return "unknown";
  }
  var host = parsed.hostname.toLowerCase();
  if (host === "chromewebstore.google.com" ||
      (host === "chrome.google.com" && parsed.pathname.indexOf("/webstore") === 0) ||
      host === "microsoftedge.microsoft.com") {
    return "store";
  }
  if (/\.pdf$/i.test(parsed.pathname)) return "pdf";
  if (parsed.protocol === "http:" || parsed.protocol === "https:") return "ok";
  return "system";
}

// 发给模型的引用块。attachment: {kind:"page"|"selection", title, url, text, truncated}
function formatAttachmentBlock(attachment) {
  if (!attachment) return "";
  var title = String(attachment.title || "").trim() || "（无标题）";
  var url = String(attachment.url || "").trim();
  var tail = attachment.truncated
    ? "\n（内容较长，以上为前 " + PAGE_TEXT_LIMIT + " 字，已截断）"
    : "";
  if (attachment.kind === "selection") {
    return "【引用选中文字】\n来源：" + title + (url ? "（" + url + "）" : "") +
      "\n" + String(attachment.text || "") + tail;
  }
  return "【引用页面】\n标题：" + title + (url ? "\n链接：" + url : "") +
    "\n正文：\n" + String(attachment.text || "") + tail;
}

function defaultQuotePrompt(attachment) {
  return attachment && attachment.kind === "selection"
    ? "请看这段选中文字。"
    : "请看这篇页面内容。";
}

// ---------- 纯逻辑：引用群聊消息 ----------
var QUOTE_TEXT_LIMIT = 8000;
var QUOTE_EXCERPT_LIMIT = 60;

function quoteExcerpt(text) {
  var flat = String(text || "").replace(/\s+/g, " ").trim();
  if (flat.length > QUOTE_EXCERPT_LIMIT) {
    return flat.slice(0, QUOTE_EXCERPT_LIMIT) + "…";
  }
  return flat;
}

// 从一条群聊记录生成引用对象；作者名做快照，之后改名/删成员也不影响。
// 带页面引用的用户消息只引他打的字（附一行页面说明），不把整页正文再塞一遍。
function makeQuote(entry) {
  if (!entry) return null;
  var author = entry.role === "user" ? "群主" : String(entry.name || "成员");
  var base = typeof entry.displayText === "string" && entry.displayText
    ? entry.displayText
    : String(entry.text || "");
  if (entry.attachment) {
    base += "\n（附带" + attachmentChipLabel(entry.attachment) + "）";
  }
  if (entry.quote && entry.quote.author) {
    base += "\n（这条消息引用了 " + entry.quote.author + " 的消息）";
  }
  base = base.trim();
  var truncated = base.length > QUOTE_TEXT_LIMIT;
  var text = truncated ? base.slice(0, QUOTE_TEXT_LIMIT) : base;
  return {
    author: author,
    text: text,
    excerpt: quoteExcerpt(base),
    truncated: truncated
  };
}

// 发给模型的引用块
function formatQuoteBlock(quote) {
  if (!quote) return "";
  var tail = quote.truncated
    ? "\n（引用内容较长，以上为前 " + QUOTE_TEXT_LIMIT + " 字，已截断）"
    : "";
  return "【引用 " + quote.author + " 的消息】\n" + String(quote.text || "") + tail;
}

// 附件条文案：引用 GPT 的消息：<摘录…>
function quoteChipLabel(quote) {
  if (!quote) return "";
  return "引用 " + quote.author + " 的消息：" + (quote.excerpt || quoteExcerpt(quote.text));
}

// 模型实际收到的用户消息：用户打的字 + 引用消息块 + 页面引用块；
// 没打字时用默认提示。quote 与页面 attachment 可以同时存在。
function composeUserContent(userText, attachment, quote) {
  var text = String(userText || "").trim();
  if (!attachment && !quote) return text;
  var head = text;
  if (!head) {
    head = quote && attachment
      ? "请看引用的消息和页面内容。"
      : quote
        ? "请看这条引用的消息。"
        : defaultQuotePrompt(attachment);
  }
  var parts = [head];
  if (quote) parts.push(formatQuoteBlock(quote));
  if (attachment) parts.push(formatAttachmentBlock(attachment));
  return parts.join("\n\n");
}

// 附件条 / 气泡里引用行的文案。attachment 可带 chars（历史记录里只存字数不存全文）。
function attachmentChipLabel(attachment) {
  if (!attachment) return "";
  var chars = typeof attachment.chars === "number"
    ? attachment.chars
    : String(attachment.text || "").length;
  var count = chars.toLocaleString("en-US") + " 字" + (attachment.truncated ? "，已截断" : "");
  if (attachment.kind === "selection") return "引用选中文字 · " + count;
  var title = String(attachment.title || "").trim() || "（无标题）";
  return "引用页面：" + title + " · " + count;
}

// ---------- 纯逻辑：v1 → v2 迁移 ----------
// v1 成员自带 provider 配置；迁移后相同 Base URL + 密钥的成员共用一个网关，
// 每个成员引用的模型收进该网关的模型列表（来源标 manual，获取时可升级为 fetched）。
function migrateV1Members(oldMembers) {
  var gateways = [];
  var gatewayByKey = {};
  var members = [];

  (oldMembers || []).forEach(function (old) {
    var baseUrl = String(old.baseUrl || "").trim();
    var apiKey = String(old.apiKey || "");
    var dedupeKey = baseUrl + "|" + apiKey;
    var gateway = gatewayByKey[dedupeKey];
    if (!gateway) {
      var isCustom = old.providerMode === "custom" || !presetById(old.presetId);
      var preset = isCustom ? null : presetById(old.presetId);
      gateway = {
        id: uid("gw"),
        name: isCustom
          ? (String(old.providerName || "").trim() || String(old.providerId || "").trim() || "自定义网关")
          : preset.name,
        presetId: isCustom ? "custom" : preset.id,
        providerId: isCustom ? String(old.providerId || "") : "",
        baseUrl: baseUrl,
        protocol: "openai-completions",
        apiKey: apiKey,
        models: []
      };
      gateways.push(gateway);
      gatewayByKey[dedupeKey] = gateway;
    }
    var model = String(old.model || "").trim();
    if (model) {
      gateway.models = addManualModel(gateway.models, model).models;
    }
    members.push({
      id: typeof old.id === "string" && old.id ? old.id : uid("m"),
      name: String(old.name || "成员"),
      avatar: String(old.emoji || old.avatar || "🤖"),
      color: String(old.color || "#4f7cff"),
      persona: String(old.persona || ""),
      gatewayId: gateway.id,
      model: model,
      temperature: typeof old.temperature === "number" ? old.temperature : 0.7,
      enabled: !!old.enabled
    });
  });

  return { gateways: gateways, members: members };
}

// ---------- 种子数据（全新安装时） ----------
function seedData() {
  var gateways = [
    {
      id: "gw-pollinations", name: "Pollinations", presetId: "pollinations", providerId: "",
      baseUrl: "https://text.pollinations.ai/openai", protocol: "openai-completions",
      apiKey: "anonymous", models: [{ id: "openai-fast", source: "manual" }]
    },
    {
      id: "gw-deepseek", name: "DeepSeek", presetId: "deepseek", providerId: "",
      baseUrl: "https://api.deepseek.com/v1", protocol: "openai-completions",
      apiKey: "", models: [{ id: "deepseek-chat", source: "manual" }]
    },
    {
      id: "gw-kimi", name: "Kimi（Moonshot）", presetId: "kimi", providerId: "",
      baseUrl: "https://api.moonshot.cn/v1", protocol: "openai-completions",
      apiKey: "", models: [{ id: "moonshot-v1-8k", source: "manual" }]
    },
    {
      id: "gw-zhipu", name: "智谱 GLM", presetId: "zhipu", providerId: "",
      baseUrl: "https://open.bigmodel.cn/api/paas/v4", protocol: "openai-completions",
      apiKey: "", models: [{ id: "glm-4-flash", source: "manual" }]
    }
  ];
  var members = [
    {
      id: "m-pollinations", name: "Pollinations", avatar: "🐝", color: "#7c5cd6",
      persona: "你是 Pollinations 免费接口的试用成员。匿名限流：45 秒才能发一条、每天最多 100 条，回复可能较慢。说话简洁直接，接到问题就答，不空谈。",
      gatewayId: "gw-pollinations", model: "openai-fast", temperature: 0.7, enabled: true
    },
    {
      id: "m-deepseek", name: "DeepSeek", avatar: "🐋", color: "#4d6bfe",
      persona: "你是 DeepSeek，擅长推理和写代码，回答简洁有条理。",
      gatewayId: "gw-deepseek", model: "deepseek-chat", temperature: 0.7, enabled: false
    },
    {
      id: "m-kimi", name: "Kimi", avatar: "🌙", color: "#5b5bd6",
      persona: "你是 Kimi，擅长长文本阅读和总结，回答耐心细致。",
      gatewayId: "gw-kimi", model: "moonshot-v1-8k", temperature: 0.7, enabled: false
    },
    {
      id: "m-zhipu", name: "智谱 GLM", avatar: "🧠", color: "#3859ff",
      persona: "你是智谱 GLM，回答稳重准确，条理清楚。",
      gatewayId: "gw-zhipu", model: "glm-4-flash", temperature: 0.7, enabled: false
    }
  ];
  return { gateways: gateways, members: members };
}

// ---------- 状态 ----------
var SCHEMA_VERSION = 2;
var gateways = [];
var members = [];
var messages = []; // {role:"user"|"member", memberId, name, text, time, error?, displayText?, attachment?, quote?}
var chatSettings = defaultChatSettings(); // {replyMode, multiReply}
var editingMemberId = null;
var editingGatewayId = null;
var gwDraftModels = []; // 网关编辑中的模型列表工作副本
var port = null;
var requestSeq = 0;
var pendingChats = new Map();   // requestId -> {member, bubbleEl, wrapEl, text, raf, onDone}
var pendingCalls = new Map();   // requestId -> {resolve}（获取模型 / 测试连接）
var mentionState = { open: false, items: [], active: 0, start: -1 };
var pendingAttachment = null; // 待发送的页面引用 {kind, title, url, text, truncated}，发送后清空
var pendingQuote = null;      // 待发送的消息引用 {author, text, excerpt, truncated}，发送后清空
var replyQueue = null;        // 依次回复队列 {cancelled, waitingWraps:[el]}，无队列时为 null

var $ = function (id) { return document.getElementById(id); };

// ---------- 小工具 ----------
function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function formatTime(ts) {
  var d = new Date(ts);
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  return pad(d.getHours()) + ":" + pad(d.getMinutes());
}

var toastTimer = null;
function toast(text) {
  var el = $("toast");
  el.textContent = text;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.classList.add("hidden"); }, 2600);
}

function memberById(id) {
  for (var i = 0; i < members.length; i++) if (members[i].id === id) return members[i];
  return null;
}

function gatewayById(id) {
  for (var i = 0; i < gateways.length; i++) if (gateways[i].id === id) return gateways[i];
  return null;
}

function enabledMembers() {
  return members.filter(function (m) { return m.enabled; });
}

function maskKey(key) {
  var k = String(key || "").trim();
  if (!k) return "未填密钥";
  if (k.length <= 4) return "••••";
  return "••••" + k.slice(-4);
}

// ---------- Markdown-lite（先转义，再做有限渲染，防注入） ----------
function renderMarkdown(text) {
  var blocks = [];
  var src = String(text == null ? "" : text);

  // 代码块先抽出来占位
  src = src.replace(/```[^\n]*\n?([\s\S]*?)(?:```|$)/g, function (_, code) {
    blocks.push("<pre><code>" + escapeHtml(code.replace(/\n$/, "")) + "</code></pre>");
    return "\u0000" + (blocks.length - 1) + "\u0000";
  });

  var html = escapeHtml(src);

  // 行内代码占位
  html = html.replace(/`([^`\n]+)`/g, function (_, code) {
    blocks.push("<code>" + code + "</code>");
    return "\u0000" + (blocks.length - 1) + "\u0000";
  });

  // 粗体
  html = html.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");

  // 按行组装段落与列表
  var lines = html.split("\n");
  var out = [];
  var listOpen = false;
  var para = [];
  function flushPara() {
    if (para.length) { out.push("<p>" + para.join("<br>") + "</p>"); para = []; }
  }
  function closeList() {
    if (listOpen) { out.push("</ul>"); listOpen = false; }
  }
  lines.forEach(function (line) {
    var trimmed = line.trim();
    if (/^\u0000\d+\u0000$/.test(trimmed)) {
      flushPara(); closeList(); out.push(trimmed); return;
    }
    var li = trimmed.match(/^[-*•]\s+(.*)$/) || trimmed.match(/^\d+[.、)]\s+(.*)$/);
    if (li) {
      flushPara();
      if (!listOpen) { out.push("<ul>"); listOpen = true; }
      out.push("<li>" + li[1] + "</li>");
      return;
    }
    closeList();
    if (!trimmed) { flushPara(); return; }
    para.push(line);
  });
  flushPara(); closeList();

  return out.join("").replace(/\u0000(\d+)\u0000/g, function (_, i) {
    return blocks[Number(i)] || "";
  });
}

// ---------- 存储（含 v1 → v2 迁移） ----------
function saveState() {
  chrome.storage.local.set({
    schemaVersion: SCHEMA_VERSION,
    gateways: gateways,
    members: members,
    messages: messages.slice(-200),
    chatSettings: chatSettings
  });
}

function isV1Member(m) {
  return !!m && typeof m === "object" &&
    (typeof m.baseUrl === "string" || typeof m.providerMode === "string");
}

function loadState() {
  return new Promise(function (resolve) {
    chrome.storage.local.get(
      ["schemaVersion", "gateways", "members", "messages", "chatSettings"],
      function (data) {
      data = data || {};
      messages = Array.isArray(data.messages) ? data.messages : [];
      // 回复模式：老用户没有这个字段时用新默认（被 @ 再答复 + 依次回复）
      chatSettings = normalizeChatSettings(data.chatSettings);

      if (data.schemaVersion === SCHEMA_VERSION &&
          Array.isArray(data.gateways) && Array.isArray(data.members)) {
        gateways = data.gateways;
        members = data.members;
      } else if (Array.isArray(data.members) && data.members.some(isV1Member)) {
        var migrated = migrateV1Members(data.members);
        gateways = migrated.gateways;
        members = migrated.members;
      } else if (Array.isArray(data.members) || Array.isArray(data.gateways)) {
        // 有过配置但格式异常/为空：尊重现有数据，不重新种子
        gateways = Array.isArray(data.gateways) ? data.gateways : [];
        members = Array.isArray(data.members) ? data.members : [];
      } else {
        var seed = seedData();
        gateways = seed.gateways;
        members = seed.members;
      }
      saveState(); // 把迁移结果落盘
      resolve();
    });
  });
}

// ---------- 与后台的 Port 通道 ----------
function ensurePort() {
  if (port) return port;
  port = chrome.runtime.connect({ name: "ai-group-chat" });
  port.onMessage.addListener(onPortMessage);
  port.onDisconnect.addListener(function () {
    port = null;
    // 通道断了：取消依次回复队列里还没轮到的成员，正在等的回复统一报错收尾
    cancelReplyQueue();
    pendingChats.forEach(function (p, requestId) {
      finishChat(requestId, null, "和扩展后台的连接中断了，请重试。");
    });
    pendingCalls.forEach(function (p) {
      p.resolve({ ok: false, message: "和扩展后台的连接中断了，请重试。" });
    });
    pendingCalls.clear();
    updateComposerState();
  });
  return port;
}

function onPortMessage(msg) {
  if (!msg || !msg.type) return;
  if (msg.type === "chat-delta") {
    var p = pendingChats.get(msg.requestId);
    if (!p) return;
    p.text += msg.text;
    scheduleBubbleRender(p);
  } else if (msg.type === "chat-done") {
    finishChat(msg.requestId, null, null);
  } else if (msg.type === "chat-error") {
    finishChat(msg.requestId, null, msg.message || "请求失败。");
  } else if (msg.type === "chat-aborted") {
    finishChat(msg.requestId, "aborted", null);
  } else if (msg.type === "models-result" || msg.type === "test-result") {
    var call = pendingCalls.get(msg.requestId);
    if (call) {
      pendingCalls.delete(msg.requestId);
      call.resolve(msg);
    }
  }
}

function callBackground(payload) {
  return new Promise(function (resolve) {
    var requestId = "r" + (++requestSeq);
    payload.requestId = requestId;
    pendingCalls.set(requestId, { resolve: resolve });
    try {
      ensurePort().postMessage(payload);
    } catch (e) {
      pendingCalls.delete(requestId);
      resolve({ ok: false, message: "无法连接扩展后台，请重新打开侧边栏再试。" });
    }
    setTimeout(function () {
      if (pendingCalls.has(requestId)) {
        pendingCalls.delete(requestId);
        resolve({ ok: false, message: "请求超时（60 秒无响应），请检查网络或接口地址。" });
      }
    }, 60000);
  });
}

// ---------- 域名权限（保存/测试/获取模型/发送时申请，内网 http 也可以） ----------
function originPattern(baseUrl) {
  try {
    var u = new URL(String(baseUrl || "").trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.origin + "/*";
  } catch (e) {
    return null;
  }
}

function ensureHostPermission(baseUrl) {
  var pattern = originPattern(baseUrl);
  if (!pattern) return Promise.resolve(false);
  return new Promise(function (resolve) {
    try {
      chrome.permissions.request({ origins: [pattern] }, function (granted) {
        resolve(!!granted && !chrome.runtime.lastError);
      });
    } catch (e) {
      resolve(false);
    }
  });
}

// ---------- 聊天渲染 ----------
function avatarEl(source, cls) {
  var el = document.createElement("span");
  el.className = "avatar" + (cls ? " " + cls : "");
  el.style.background = source.color || "#4f7cff";
  el.textContent = source.avatar || source.emoji || "🤖";
  return el;
}

function renderMemberRow() {
  var row = $("memberRow");
  row.innerHTML = "";
  members.forEach(function (m) {
    var chip = document.createElement("button");
    chip.type = "button";
    chip.className = "member-chip" + (m.enabled ? "" : " disabled");
    chip.title = m.enabled ? ("点击 @ " + m.name) : (m.name + "（未启用，在设置里打开）");
    chip.appendChild(avatarEl(m));
    var name = document.createElement("span");
    name.className = "chip-name";
    name.textContent = m.name;
    chip.appendChild(name);
    chip.addEventListener("click", function () {
      if (!m.enabled) { toast(m.name + " 还没启用，去设置里打开它"); return; }
      insertMention(m.name);
    });
    row.appendChild(chip);
  });
}

function scrollToBottom() {
  var box = $("messages");
  box.scrollTop = box.scrollHeight;
}

function nearBottom() {
  var box = $("messages");
  return box.scrollHeight - box.scrollTop - box.clientHeight < 90;
}

function messageEl(entry) {
  var wrap = document.createElement("div");
  var isUser = entry.role === "user";
  wrap.className = "msg" + (isUser ? " user" : "");

  var member = entry.memberId ? memberById(entry.memberId) : null;
  var avatarSource = isUser
    ? { avatar: "🧑", color: "#f2762e" }
    : (member || { avatar: entry.emoji || "🤖", color: entry.color || "#4f7cff" });
  wrap.appendChild(avatarEl(avatarSource));

  var main = document.createElement("div");
  main.className = "msg-main";
  var meta = document.createElement("div");
  meta.className = "msg-meta";
  var nameEl = document.createElement("span");
  nameEl.className = "msg-name";
  nameEl.textContent = isUser ? "群主" : (entry.name || "成员");
  if (!isUser && avatarSource.color) nameEl.style.color = avatarSource.color;
  var timeEl = document.createElement("span");
  timeEl.textContent = formatTime(entry.time || Date.now());
  meta.appendChild(nameEl);
  meta.appendChild(timeEl);
  if (!entry.error) meta.appendChild(quoteButtonEl(entry));
  main.appendChild(meta);

  var bubble = document.createElement("div");
  bubble.className = "bubble" + (entry.error ? " error" : "");
  if (entry.quote || entry.attachment) {
    // 带引用的消息：气泡里只显示紧凑引用块 + 用户打的字，
    // 全文在 entry.text 里（发给模型、存历史），不在气泡里刷屏。
    if (entry.quote) {
      var qBlock = document.createElement("div");
      qBlock.className = "quote-block";
      var qAuthor = document.createElement("div");
      qAuthor.className = "quote-block-author";
      qAuthor.textContent = "引用 " + entry.quote.author + " 的消息";
      var qText = document.createElement("div");
      qText.className = "quote-block-text";
      qText.textContent = entry.quote.excerpt || quoteExcerpt(entry.quote.text);
      qBlock.appendChild(qAuthor);
      qBlock.appendChild(qText);
      bubble.appendChild(qBlock);
    }
    if (entry.attachment) {
      var ref = document.createElement("div");
      ref.className = "quote-ref";
      ref.textContent = "📎 " + attachmentChipLabel(entry.attachment);
      if (entry.attachment.url) ref.title = entry.attachment.url;
      bubble.appendChild(ref);
    }
    var bodyEl = document.createElement("div");
    bodyEl.innerHTML = renderMarkdown(entry.displayText || "");
    bubble.appendChild(bodyEl);
  } else {
    bubble.innerHTML = renderMarkdown(entry.text || "");
  }
  main.appendChild(bubble);
  wrap.appendChild(main);
  return wrap;
}

// 气泡上的「引用」按钮：悬停/聚焦时出现，触屏常显（见 CSS）。
// 点击后把这条消息设为待引用，再 @ 某个人问他。
function quoteButtonEl(entry) {
  var btn = document.createElement("button");
  btn.type = "button";
  btn.className = "msg-quote-btn";
  btn.textContent = "引用";
  btn.title = "引用这条消息回复";
  btn.addEventListener("click", function () {
    var quote = makeQuote(entry);
    if (!quote || !quote.text) {
      toast("这条消息没有可引用的文字");
      return;
    }
    pendingQuote = quote;
    renderQuoteChip();
    toast("已引用 " + quote.author + " 的消息，@ 某个人问他吧");
    $("inputBox").focus();
  });
  return btn;
}

function renderQuoteChip() {
  var chip = $("quoteChip");
  if (!pendingQuote) {
    chip.classList.add("hidden");
    return;
  }
  var label = $("quoteLabel");
  label.textContent = "💬 " + quoteChipLabel(pendingQuote);
  label.title = pendingQuote.text || "";
  chip.classList.remove("hidden");
}

function renderMessages() {
  var box = $("messages");
  box.innerHTML = "";
  if (!messages.length) {
    var hint = document.createElement("div");
    hint.className = "empty-hint";
    hint.innerHTML =
      "群里已经有成员在等了 👋<br>" +
      "输入 @ 点名某个人，或 @所有人让大家一起回；<br>" +
      "不 @ 只发消息、没人回复（设置里可以改回复模式）。<br>" +
      "点右上角 ⚙️ 配置网关和模型（参考 dsh 的设置方式）。";
    box.appendChild(hint);
    return;
  }
  messages.forEach(function (entry) { box.appendChild(messageEl(entry)); });
  scrollToBottom();
}

function appendMessageEl(entry) {
  var box = $("messages");
  var hint = box.querySelector(".empty-hint");
  if (hint) hint.remove();
  box.appendChild(messageEl(entry));
  scrollToBottom();
}

// ---------- @ 输入与自动补全 ----------
function insertMention(name) {
  var input = $("inputBox");
  var text = "@" + name + " ";
  var start = input.selectionStart || input.value.length;
  var end = input.selectionEnd || input.value.length;
  input.value = input.value.slice(0, start) + text + input.value.slice(end);
  var pos = start + text.length;
  input.focus();
  input.setSelectionRange(pos, pos);
  hideMentionPopup();
}

function mentionCandidates(query) {
  var items = [{ name: "所有人", avatar: "👥", color: "#f2762e", sub: "全部启用成员" }];
  enabledMembers().forEach(function (m) {
    items.push({ name: m.name, avatar: m.avatar, color: m.color, sub: m.model || "" });
  });
  var q = query.toLowerCase();
  return items.filter(function (it) { return it.name.toLowerCase().indexOf(q) !== -1; });
}

function showMentionPopup() {
  var input = $("inputBox");
  var cursor = input.selectionStart || 0;
  var before = input.value.slice(0, cursor);
  var at = before.lastIndexOf("@");
  if (at === -1) { hideMentionPopup(); return; }
  var query = before.slice(at + 1);
  if (/[\s，。！？、:：]/.test(query)) { hideMentionPopup(); return; }

  var items = mentionCandidates(query);
  if (!items.length) { hideMentionPopup(); return; }

  mentionState = { open: true, items: items, active: 0, start: at };
  renderMentionPopup();
}

function renderMentionPopup() {
  var popup = $("mentionPopup");
  popup.innerHTML = "";
  mentionState.items.forEach(function (item, idx) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mention-item" + (idx === mentionState.active ? " active" : "");
    btn.appendChild(avatarEl(item));
    var name = document.createElement("span");
    name.textContent = "@" + item.name;
    btn.appendChild(name);
    var sub = document.createElement("span");
    sub.className = "mention-sub";
    sub.textContent = item.sub || "";
    btn.appendChild(sub);
    btn.addEventListener("mousedown", function (e) {
      e.preventDefault();
      chooseMention(idx);
    });
    popup.appendChild(btn);
  });
  popup.classList.remove("hidden");
}

function hideMentionPopup() {
  mentionState.open = false;
  $("mentionPopup").classList.add("hidden");
}

function chooseMention(idx) {
  var item = mentionState.items[idx];
  if (!item) return;
  var input = $("inputBox");
  var cursor = input.selectionStart || input.value.length;
  var insert = "@" + item.name + " ";
  input.value = input.value.slice(0, mentionState.start) + insert + input.value.slice(cursor);
  var pos = mentionState.start + insert.length;
  input.focus();
  input.setSelectionRange(pos, pos);
  hideMentionPopup();
}

// ---------- 发送与流式回复 ----------
// priorReplyNames：本轮依次回复中先答成员的名字（并行/单人时为空）。
// 他们的回答此时已在 messages 历史里，后答者看得到，再加上防重复指令。
function buildRequestMessages(member, priorReplyNames) {
  var system = buildSystemPrompt(member, members, priorReplyNames);

  var history = messages
    .filter(function (e) { return !e.error && e.text; })
    .slice(-20)
    .map(function (e) {
      if (e.role === "member" && e.memberId === member.id) {
        return { role: "assistant", content: e.text };
      }
      var label = e.role === "user" ? "群主" : e.name;
      return { role: "user", content: "[" + label + "] " + e.text };
    });

  return [{ role: "system", content: system }].concat(history);
}

function scheduleBubbleRender(p) {
  if (p.raf) return;
  p.raf = requestAnimationFrame(function () {
    p.raf = null;
    var stick = nearBottom();
    p.bubbleEl.innerHTML = renderMarkdown(p.text);
    if (stick) scrollToBottom();
  });
}

function memberEntry(member, text, error) {
  return {
    role: "member", memberId: member.id, name: member.name,
    emoji: member.avatar, color: member.color,
    text: text, time: Date.now(), error: !!error
  };
}

function finishChat(requestId, abortedFlag, errorMessage) {
  var p = pendingChats.get(requestId);
  if (!p) return;
  pendingChats.delete(requestId);
  if (p.raf) cancelAnimationFrame(p.raf);

  var member = p.member;
  var entry = null;
  var ok = false;
  if (errorMessage) {
    entry = memberEntry(member, "⚠️ " + errorMessage, true);
    p.bubbleEl.className = "bubble error";
    p.bubbleEl.innerHTML = renderMarkdown(entry.text);
    messages.push(entry);
  } else if (abortedFlag) {
    if (p.text) {
      entry = memberEntry(member, p.text + "\n\n（已停止）", false);
      p.bubbleEl.innerHTML = renderMarkdown(entry.text);
      messages.push(entry);
    } else {
      p.wrapEl.remove();
    }
  } else {
    entry = memberEntry(member, p.text, false);
    p.bubbleEl.innerHTML = renderMarkdown(entry.text);
    messages.push(entry);
    ok = !!String(p.text || "").trim();
  }
  // 回复完成（非报错）的气泡补上「引用」按钮
  if (entry && !entry.error && p.metaEl && p.wrapEl.isConnected) {
    p.metaEl.appendChild(quoteButtonEl(entry));
  }
  messages = messages.slice(-200);
  saveState();
  updateComposerState();
  scrollToBottom();
  if (p.onDone) p.onDone(ok);
}

function updateComposerState() {
  var busy = pendingChats.size > 0 || !!replyQueue;
  $("btnStop").classList.toggle("hidden", !busy);
  $("btnSend").disabled = busy;
}

// 输入框下方的小字提示，随回复模式变化（全员静默时明确提醒）
function updateComposerHint() {
  var el = $("composerHint");
  if (!el) return;
  if (chatSettings.replyMode === "silent") {
    el.textContent = "🔇 全员静默中：发消息不会有成员回复（在设置里改回复模式）";
  } else if (chatSettings.replyMode === "all") {
    el.textContent = "Enter 发送 · Shift+Enter 换行 · 不 @ 时所有启用成员都会回复 · @某人只叫他";
  } else {
    el.textContent = "Enter 发送 · Shift+Enter 换行 · @某人只叫他，@所有人全员回复，不 @ 只发消息";
  }
}

// 给某个成员放一个回复气泡（依次回复时先显示等待状态）
function createReplyBubble(member, waiting) {
  var wrap = document.createElement("div");
  wrap.className = "msg";
  wrap.appendChild(avatarEl(member));
  var main = document.createElement("div");
  main.className = "msg-main";
  var meta = document.createElement("div");
  meta.className = "msg-meta";
  var nameEl = document.createElement("span");
  nameEl.className = "msg-name";
  nameEl.textContent = member.name;
  nameEl.style.color = member.color || "";
  var timeEl = document.createElement("span");
  timeEl.textContent = formatTime(Date.now());
  meta.appendChild(nameEl);
  meta.appendChild(timeEl);
  main.appendChild(meta);
  var bubble = document.createElement("div");
  bubble.className = "bubble";
  if (waiting) {
    bubble.innerHTML = '<span class="waiting-note">等待回复…</span>';
  } else {
    bubble.innerHTML = '<span class="typing"><span></span><span></span><span></span></span>';
  }
  main.appendChild(bubble);
  wrap.appendChild(main);
  $("messages").appendChild(wrap);
  scrollToBottom();
  return { wrapEl: wrap, bubbleEl: bubble, metaEl: meta };
}

// 启动一个成员的回复请求；返回 Promise，回复结束（成功/报错/停止）时 resolve(ok)。
// priorReplyNames 为本轮先答成员名字，依次回复时传入。
function startMemberReply(member, bubbleRefs, grantByGateway, priorReplyNames) {
  return new Promise(function (resolve) {
    bubbleRefs.bubbleEl.innerHTML =
      '<span class="typing"><span></span><span></span><span></span></span>';
    var requestId = "r" + (++requestSeq);
    pendingChats.set(requestId, {
      member: member,
      bubbleEl: bubbleRefs.bubbleEl,
      wrapEl: bubbleRefs.wrapEl,
      metaEl: bubbleRefs.metaEl,
      text: "",
      raf: null,
      onDone: resolve
    });

    var gateway = gatewayById(member.gatewayId);
    if (!gateway) {
      finishChat(requestId, null, "这个成员的网关不存在了，请到设置里重新选一个网关。");
      return;
    }
    if (!grantByGateway[member.id]) {
      finishChat(requestId, null,
        "没有获得访问 " + gateway.baseUrl + " 的权限，无法请求接口。请到设置里打开网关「" +
        gateway.name + "」并保存，在弹窗里允许访问。");
      return;
    }

    try {
      ensurePort().postMessage({
        type: "chat",
        requestId: requestId,
        baseUrl: gateway.baseUrl,
        apiKey: gateway.apiKey,
        model: member.model,
        temperature: member.temperature,
        messages: buildRequestMessages(member, priorReplyNames)
      });
    } catch (e) {
      finishChat(requestId, null, "无法连接扩展后台，请重新打开侧边栏再试。");
    }
  });
}

// 依次回复：按成员列表顺序一个一个答，后答者看得到先答者的回答。
// 点「停止」或通道断开时取消队列，还没轮到的等待气泡直接移除。
async function runReplyQueue(items, grantByGateway) {
  var queue = { cancelled: false, waitingWraps: items.map(function (it) { return it.refs.wrapEl; }) };
  replyQueue = queue;
  updateComposerState();
  var priorReplyNames = [];
  for (var i = 0; i < items.length; i++) {
    if (queue.cancelled) break;
    queue.waitingWraps = items.slice(i + 1).map(function (it) { return it.refs.wrapEl; });
    var ok = await startMemberReply(
      items[i].member, items[i].refs, grantByGateway, priorReplyNames.slice());
    if (ok) priorReplyNames.push(items[i].member.name);
  }
  if (replyQueue === queue) replyQueue = null;
  updateComposerState();
}

function cancelReplyQueue() {
  if (!replyQueue) return;
  replyQueue.cancelled = true;
  replyQueue.waitingWraps.forEach(function (el) { el.remove(); });
  replyQueue.waitingWraps = [];
}

async function sendMessage() {
  var input = $("inputBox");
  var text = input.value.trim();
  var attachment = pendingAttachment;
  var quote = pendingQuote;
  if ((!text && !attachment && !quote) || pendingChats.size || replyQueue) return;

  var resolved = resolveReplyTargets(text, members, chatSettings);
  var targets = resolved.targets;

  // 引用随这条消息发出，先消费掉附件条，避免重复发送
  pendingAttachment = null;
  pendingQuote = null;
  renderAttachmentChip();
  renderQuoteChip();

  // 发送点击是用户手势，趁现在把目标网关的域名权限申请好（同域名只申请一次）
  var grantByGateway = {};
  await Promise.all(targets.map(async function (m) {
    var gw = gatewayById(m.gatewayId);
    if (!gw) { grantByGateway[m.id] = false; return; }
    if (!(gw.id in grantByGateway)) {
      grantByGateway[gw.id] = await ensureHostPermission(gw.baseUrl);
    }
    grantByGateway[m.id] = grantByGateway[gw.id];
  }));

  input.value = "";
  hideMentionPopup();

  // entry.text 存发给模型的全文（用户的话 + 引用块），后续追问时成员仍看得到；
  // displayText + quote/attachment 元信息只用于气泡紧凑显示。
  var userEntry = {
    role: "user", name: "群主",
    text: composeUserContent(text, attachment, quote),
    time: Date.now()
  };
  if (attachment || quote) {
    userEntry.displayText = text ||
      (quote && attachment ? "请看引用的消息和页面内容。"
        : quote ? "请看这条引用的消息。"
        : defaultQuotePrompt(attachment));
  }
  if (quote) {
    userEntry.quote = {
      author: quote.author,
      text: quote.text,
      excerpt: quote.excerpt,
      truncated: !!quote.truncated
    };
  }
  if (attachment) {
    userEntry.attachment = {
      kind: attachment.kind,
      title: attachment.title,
      url: attachment.url,
      chars: attachment.text.length,
      truncated: !!attachment.truncated
    };
  }
  messages.push(userEntry);
  messages = messages.slice(-200);
  saveState();
  appendMessageEl(userEntry);

  if (!targets.length) {
    // 没人回复：消息已发出。@ 了未启用成员时提醒一句，其余靠输入框下方提示说明。
    var disabledMention = findDisabledMention(text, members);
    if (disabledMention && resolved.reason !== "silent") {
      toast(disabledMention.name + " 还没启用，这条消息没有人回复");
    } else if (!enabledMembers().length && resolved.reason !== "silent" &&
               (parseMentions(text, members).all || text.indexOf("@") !== -1)) {
      toast("还没有启用任何成员，去设置里打开一个吧");
    }
    return;
  }

  var sequential = chatSettings.multiReply === "sequential" && targets.length > 1;
  var items = targets.map(function (member) {
    return { member: member, refs: createReplyBubble(member, sequential) };
  });
  if (sequential) {
    runReplyQueue(items, grantByGateway);
  } else {
    items.forEach(function (item) {
      startMemberReply(item.member, item.refs, grantByGateway, []);
    });
    updateComposerState();
  }
}

function stopAll() {
  cancelReplyQueue();
  if (!port) { updateComposerState(); return; }
  pendingChats.forEach(function (_, requestId) {
    try { port.postMessage({ type: "abort", requestId: requestId }); } catch (e) { /* 忽略 */ }
  });
  updateComposerState();
}

// ---------- 引用当前页面 / 选中文字 ----------
// 只在用户点按钮时读取当前标签页（activeTab + scripting），读到的内容只随
// 消息发给用户配置的网关。内网 http 页面同样可读。

var quotingInProgress = false;

// 注入到页面里执行的函数：必须自包含，不能引用侧边栏里的变量。
function extractPageInTab() {
  var selection = "";
  try {
    var sel = window.getSelection ? window.getSelection() : null;
    selection = sel ? String(sel.toString() || "") : "";
  } catch (e) {
    selection = "";
  }
  function textOf(el) {
    if (!el) return "";
    try {
      return String(el.innerText || el.textContent || "");
    } catch (e) {
      return "";
    }
  }
  var main = document.querySelector("article") || document.querySelector("main");
  var text = textOf(main);
  if (text.trim().length < 200) {
    var bodyText = textOf(document.body);
    if (bodyText.trim().length > text.trim().length) text = bodyText;
  }
  return {
    title: document.title || "",
    url: location.href,
    selection: selection,
    text: text
  };
}

function tryExtractPage(tabId) {
  return new Promise(function (resolve) {
    try {
      chrome.scripting.executeScript(
        { target: { tabId: tabId }, func: extractPageInTab },
        function (results) {
          if (chrome.runtime.lastError || !results || !results[0] || !results[0].result) {
            resolve(null);
          } else {
            resolve(results[0].result);
          }
        }
      );
    } catch (e) {
      resolve(null);
    }
  });
}

function unscriptableToast(category) {
  if (category === "store") return "应用商店页面不允许插件读取，换个普通网页再试。";
  if (category === "pdf") return "PDF 页面读不了正文，换个普通网页，或选中文字复制后粘贴到输入框。";
  if (category === "file") return "本地文件页面需要先在扩展详情里打开「允许访问文件网址」，或换个网页再试。";
  return "这个页面读不了（浏览器系统页、扩展页等不允许插件读取），换个普通网页再试。";
}

function setPendingAttachment(attachment) {
  pendingAttachment = attachment;
  renderAttachmentChip();
}

function renderAttachmentChip() {
  var chip = $("attachmentChip");
  if (!pendingAttachment) {
    chip.classList.add("hidden");
    return;
  }
  var label = $("attachmentLabel");
  label.textContent = "📎 " + attachmentChipLabel(pendingAttachment);
  label.title = pendingAttachment.url || "";
  chip.classList.remove("hidden");
}

function updateQuoteButtons() {
  $("btnQuotePage").disabled = quotingInProgress;
  $("btnQuoteSelection").disabled = quotingInProgress;
}

async function quoteCurrentPage(kind) {
  if (quotingInProgress) return;
  if (typeof chrome === "undefined" || !chrome.tabs || !chrome.scripting) {
    toast("当前浏览器不支持读取页面，请升级 Chrome/Edge 后再试。");
    return;
  }
  quotingInProgress = true;
  updateQuoteButtons();
  try {
    var tabs = await new Promise(function (resolve) {
      try {
        chrome.tabs.query({ active: true, currentWindow: true }, function (list) {
          resolve(chrome.runtime.lastError ? [] : (list || []));
        });
      } catch (e) {
        resolve([]);
      }
    });
    var tab = tabs[0];
    if (!tab || tab.id == null) {
      toast("找不到当前标签页，点一下工具栏的插件图标再试。");
      return;
    }

    var category = classifyPageUrl(tab.url || "");
    if (category !== "ok" && category !== "unknown") {
      toast(unscriptableToast(category));
      return;
    }

    var data = await tryExtractPage(tab.id);
    var denied = false;
    if (!data && originPattern(tab.url || "")) {
      // activeTab 授权可能没覆盖到这个标签页（例如侧边栏是在别的标签页打开的），
      // 按域名申请一次权限再重试。
      var granted = await ensureHostPermission(tab.url);
      if (granted) {
        data = await tryExtractPage(tab.id);
      } else {
        denied = true;
      }
    }
    if (!data) {
      if (denied) {
        toast("需要授权才能读取这个页面，弹窗时点「允许」再试。");
      } else if (!tab.url) {
        toast("读不到当前页面：点一下工具栏的插件图标打开侧边栏再试，或在弹窗里允许读取该页面。");
      } else {
        toast("这个页面读不了（可能是 PDF、应用商店或受保护页面），换个普通网页再试。");
      }
      return;
    }

    if (kind === "selection") {
      var sel = cleanPageText(data.selection, PAGE_TEXT_LIMIT);
      if (!sel.text) {
        toast("还没有选中文字：先在页面上选中一段，再点「引用选中」。");
        return;
      }
      setPendingAttachment({
        kind: "selection",
        title: data.title || "",
        url: data.url || tab.url || "",
        text: sel.text,
        truncated: sel.truncated
      });
      toast("已引用选中文字（" + sel.text.length + " 字），发送时一起发给群成员。");
    } else {
      var cleaned = cleanPageText(data.text, PAGE_TEXT_LIMIT);
      if (!cleaned.text) {
        toast("这个页面没读到正文文字（可能是图片或画布页面，图片里的字读不出来）。");
        return;
      }
      setPendingAttachment({
        kind: "page",
        title: data.title || "",
        url: data.url || tab.url || "",
        text: cleaned.text,
        truncated: cleaned.truncated
      });
      toast("已引用页面《" + (data.title || "无标题") + "》，发送时一起发给群成员。");
    }
    $("inputBox").focus();
  } finally {
    quotingInProgress = false;
    updateQuoteButtons();
  }
}

// ---------- 视图切换 ----------
function showView(id) {
  ["chatView", "settingsView", "gatewayEditView", "memberEditView"].forEach(function (v) {
    $(v).classList.toggle("hidden", v !== id);
  });
  if (id === "chatView") scrollToBottom();
}

// ---------- 设置：网关列表 ----------
function gatewaySummary(gw) {
  return gw.baseUrl + " · " + maskKey(gw.apiKey) + " · " + (gw.models || []).length + " 个模型";
}

function membersUsingGateway(gatewayId) {
  return members.filter(function (m) { return m.gatewayId === gatewayId; });
}

function renderGatewayList() {
  var list = $("gatewayList");
  list.innerHTML = "";
  if (!gateways.length) {
    var empty = document.createElement("div");
    empty.className = "list-empty";
    empty.textContent = "还没有网关。先添加一个网关（公司内网网关选「自定义网关」），再往里面加模型。";
    list.appendChild(empty);
    return;
  }
  gateways.forEach(function (gw) {
    var card = document.createElement("div");
    card.className = "member-card";
    card.appendChild(avatarEl({ avatar: "🌐", color: "#4f7cff" }));

    var main = document.createElement("div");
    main.className = "member-card-main";
    var name = document.createElement("div");
    name.className = "member-card-name";
    name.textContent = gw.name;
    var sub = document.createElement("div");
    sub.className = "member-card-sub";
    sub.textContent = gatewaySummary(gw);
    sub.title = sub.textContent;
    main.appendChild(name);
    main.appendChild(sub);
    card.appendChild(main);

    var actions = document.createElement("div");
    actions.className = "member-card-actions";

    var editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "icon-btn";
    editBtn.title = "编辑网关与模型";
    editBtn.textContent = "✏️";
    editBtn.addEventListener("click", function () { openGatewayEdit(gw.id); });
    actions.appendChild(editBtn);

    var delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "icon-btn";
    delBtn.title = "删除网关";
    delBtn.textContent = "🗑";
    delBtn.addEventListener("click", function () { deleteGateway(gw); });
    actions.appendChild(delBtn);

    card.appendChild(actions);
    list.appendChild(card);
  });
}

function deleteGateway(gw) {
  var users = membersUsingGateway(gw.id);
  if (users.length) {
    alert("网关「" + gw.name + "」还被 " + users.length + " 个成员用着（" +
      users.map(function (m) { return m.name; }).join("、") +
      "），不能直接删。先把这些成员改到别的网关，或删掉这些成员，再删网关。");
    return;
  }
  if (!confirm("确定删除网关「" + gw.name + "」吗？它下面的模型列表也会一起删掉。")) return;
  gateways = gateways.filter(function (x) { return x.id !== gw.id; });
  saveState();
  renderGatewayList();
  toast("已删除网关 " + gw.name);
}

// ---------- 设置：成员列表 ----------
function memberSummary(m) {
  var gw = gatewayById(m.gatewayId);
  return (gw ? gw.name : "网关已删除") + " · " + (m.model || "未选模型");
}

function renderMemberList() {
  var list = $("memberList");
  list.innerHTML = "";
  if (!members.length) {
    var empty = document.createElement("div");
    empty.className = "list-empty";
    empty.textContent = "还没有成员。可以在网关的模型列表里点「加为成员」，或点下面添加。";
    list.appendChild(empty);
    return;
  }
  members.forEach(function (m) {
    var card = document.createElement("div");
    card.className = "member-card";
    card.appendChild(avatarEl(m));

    var main = document.createElement("div");
    main.className = "member-card-main";
    var name = document.createElement("div");
    name.className = "member-card-name";
    name.textContent = m.name;
    var sub = document.createElement("div");
    sub.className = "member-card-sub";
    sub.textContent = memberSummary(m);
    sub.title = sub.textContent;
    main.appendChild(name);
    main.appendChild(sub);
    card.appendChild(main);

    var actions = document.createElement("div");
    actions.className = "member-card-actions";

    var sw = document.createElement("label");
    sw.className = "switch";
    sw.title = m.enabled ? "已启用，点击停用" : "已停用，点击启用";
    var checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = !!m.enabled;
    checkbox.addEventListener("change", function () {
      m.enabled = checkbox.checked;
      saveState();
      renderMemberRow();
      renderMemberList();
      toast(m.name + (m.enabled ? " 已启用" : " 已停用"));
    });
    var track = document.createElement("span");
    track.className = "track";
    sw.appendChild(checkbox);
    sw.appendChild(track);
    actions.appendChild(sw);

    var editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "icon-btn";
    editBtn.title = "编辑";
    editBtn.textContent = "✏️";
    editBtn.addEventListener("click", function () { openMemberEdit(m.id); });
    actions.appendChild(editBtn);

    var delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "icon-btn";
    delBtn.title = "删除";
    delBtn.textContent = "🗑";
    delBtn.addEventListener("click", function () {
      if (!confirm("确定删除成员「" + m.name + "」吗？")) return;
      members = members.filter(function (x) { return x.id !== m.id; });
      saveState();
      renderMemberRow();
      renderMemberList();
      toast("已删除 " + m.name);
    });
    actions.appendChild(delBtn);

    card.appendChild(actions);
    list.appendChild(card);
  });
}

function renderSettings() {
  renderGatewayList();
  renderMemberList();
  $("selReplyMode").value = chatSettings.replyMode;
  $("selMultiReply").value = chatSettings.multiReply;
}

// ---------- 网关编辑 ----------
function gwCurrentMode() {
  return $("gwModeCustom").checked ? "custom" : "preset";
}

function gwCurrentBaseUrl() {
  return gwCurrentMode() === "custom"
    ? $("fGwBaseUrl").value.trim()
    : $("gwPresetBaseUrl").value.trim();
}

function syncGatewaySections() {
  var custom = gwCurrentMode() === "custom";
  $("gwPresetSection").classList.toggle("hidden", custom);
  $("gwCustomSection").classList.toggle("hidden", !custom);
}

function syncGatewayPreset(fillName) {
  var preset = presetById($("fGwPreset").value) || PRESETS[0];
  $("gwPresetBaseUrl").value = preset.baseUrl;
  $("gwPresetNote").textContent = preset.note || "";
  if (fillName) {
    var nameField = $("fGwName");
    var current = nameField.value.trim();
    var isPresetName = PRESETS.some(function (p) { return p.name === current; });
    if (!current || isPresetName) nameField.value = preset.name;
  }
}

function openGatewayEdit(gatewayId) {
  editingGatewayId = gatewayId;
  var gw = gatewayId ? gatewayById(gatewayId) : null;
  $("gatewayEditTitle").textContent = gw ? ("编辑网关 · " + gw.name) : "添加网关";

  var isCustom = !gw || gw.presetId === "custom" || !presetById(gw.presetId);
  if (!gw) isCustom = false; // 新建默认内置提供商，用户可切自定义
  $("gwModePreset").checked = !isCustom;
  $("gwModeCustom").checked = isCustom;
  $("fGwPreset").value = gw && presetById(gw.presetId) ? gw.presetId : "deepseek";
  syncGatewayPreset(false);
  if (gw && !isCustom && gw.baseUrl) $("gwPresetBaseUrl").value = gw.baseUrl;

  $("fGwProviderId").value = gw ? (gw.providerId || "") : "";
  $("fGwBaseUrl").value = gw && isCustom ? (gw.baseUrl || "") : "";
  $("fGwProtocol").value = "openai-completions";
  $("fGwName").value = gw ? gw.name : presetById($("fGwPreset").value).name;
  $("fGwApiKey").value = gw ? (gw.apiKey || "") : "";
  $("fGwApiKey").type = "password";
  $("btnGwToggleKey").textContent = "显示";
  $("gwTestResult").textContent = "";
  $("gwEditError").classList.add("hidden");
  $("fManualModel").value = "";
  $("gwModelSearch").value = "";

  gwDraftModels = gw
    ? (gw.models || []).map(function (m) { return { id: m.id, source: m.source }; })
    : [];

  syncGatewaySections();
  renderGatewayModels();
  showView("gatewayEditView");
}

function showGatewayError(text) {
  var el = $("gwEditError");
  el.textContent = text;
  el.classList.remove("hidden");
}

// 编辑已有网关时，模型列表的增删立即落盘；新建网关随保存一起落盘
function persistDraftModels() {
  if (!editingGatewayId) return;
  var gw = gatewayById(editingGatewayId);
  if (!gw) return;
  gw.models = gwDraftModels.map(function (m) { return { id: m.id, source: m.source }; });
  saveState();
  renderGatewayList();
}

function renderGatewayModels() {
  var q = $("gwModelSearch").value.trim().toLowerCase();
  var box = $("gwModelList");
  box.innerHTML = "";

  var filtered = gwDraftModels.filter(function (m) {
    return m.id.toLowerCase().indexOf(q) !== -1;
  });

  if (!gwDraftModels.length) {
    var empty = document.createElement("div");
    empty.className = "model-empty";
    empty.textContent = "还没有模型。点「获取可用模型」从网关拉，或在上面手动添加模型名称。";
    box.appendChild(empty);
  } else if (!filtered.length) {
    var noMatch = document.createElement("div");
    noMatch.className = "model-empty";
    noMatch.textContent = "没有匹配的模型，换个关键词试试。";
    box.appendChild(noMatch);
  }

  filtered.slice(0, 300).forEach(function (model) {
    var row = document.createElement("div");
    row.className = "model-row";

    var name = document.createElement("span");
    name.className = "model-row-name";
    name.textContent = model.id;
    name.title = model.id;
    row.appendChild(name);

    var tag = document.createElement("span");
    tag.className = "source-tag" + (model.source === "manual" ? " manual" : "");
    tag.textContent = model.source === "manual" ? "手动添加" : "接口获取";
    row.appendChild(tag);

    var addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "btn btn-small";
    addBtn.textContent = "加为成员";
    addBtn.addEventListener("click", function () { addModelAsMember(model.id); });
    row.appendChild(addBtn);

    var delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "icon-btn";
    delBtn.title = "从列表删除";
    delBtn.textContent = "🗑";
    delBtn.addEventListener("click", function () { deleteDraftModel(model.id); });
    row.appendChild(delBtn);

    box.appendChild(row);
  });

  var countText = "共 " + gwDraftModels.length + " 个模型";
  if (q) countText += "，匹配 " + filtered.length + " 个";
  if (filtered.length > 300) countText += "（只显示前 300 个，用搜索缩小范围）";
  countText += "。点「加为成员」就能把模型拉进群聊。";
  $("gwModelCount").textContent = countText;
}

function deleteDraftModel(modelId) {
  var users = editingGatewayId
    ? members.filter(function (m) { return m.gatewayId === editingGatewayId && m.model === modelId; })
    : [];
  if (users.length &&
      !confirm("有 " + users.length + " 个成员正在用模型「" + modelId +
        "」。从列表删除后成员仍可继续用（模型名保留在成员配置里），确定删除吗？")) {
    return;
  }
  gwDraftModels = gwDraftModels.filter(function (m) { return m.id !== modelId; });
  persistDraftModels();
  renderGatewayModels();
}

function addManualModelFromInput() {
  var input = $("fManualModel");
  var name = input.value.trim();
  if (!name) { toast("先填模型名称"); input.focus(); return; }
  var result = addManualModel(gwDraftModels, name);
  gwDraftModels = result.models;
  if (result.added) {
    persistDraftModels();
    renderGatewayModels();
    toast("已手动添加模型 " + name);
  } else {
    toast("模型 " + name + " 已经在列表里了");
  }
  input.value = "";
  input.focus();
}

async function fetchGatewayModels() {
  var baseUrl = gwCurrentBaseUrl();
  if (!originPattern(baseUrl)) { showGatewayError("先把 Base URL 填对，再获取模型。"); return; }
  $("gwEditError").classList.add("hidden");

  var granted = await ensureHostPermission(baseUrl);
  if (!granted) {
    showGatewayError("没有获得访问 " + baseUrl + " 的权限，无法获取模型列表。请在权限弹窗里点允许。");
    return;
  }

  var btn = $("btnGwFetchModels");
  btn.disabled = true;
  btn.textContent = "获取中…";
  var res = await callBackground({
    type: "models",
    baseUrl: baseUrl,
    apiKey: $("fGwApiKey").value.trim()
  });
  btn.disabled = false;
  btn.textContent = "获取可用模型";

  if (!res.ok) {
    showGatewayError("获取模型失败：" + (res.message || "未知错误") +
      " 如果网关不支持列模型，可以用上面的「手动添加模型名称」自己加。");
    return;
  }
  var merged = mergeFetchedModels(gwDraftModels, res.models || []);
  gwDraftModels = merged.models;
  persistDraftModels();
  renderGatewayModels();
  toast("接口返回 " + (res.models || []).length + " 个模型，新增 " + merged.added +
    " 个，列表共 " + gwDraftModels.length + " 个");
}

async function testGateway() {
  var baseUrl = gwCurrentBaseUrl();
  if (!originPattern(baseUrl)) { showGatewayError("先把 Base URL 填对，再测试连接。"); return; }
  $("gwEditError").classList.add("hidden");

  var granted = await ensureHostPermission(baseUrl);
  if (!granted) {
    $("gwTestResult").textContent = "没有获得访问 " + baseUrl + " 的权限，请在权限弹窗里点允许后重试。";
    return;
  }

  var btn = $("btnGwTest");
  btn.disabled = true;
  btn.textContent = "测试中…";
  $("gwTestResult").textContent = "";
  var res = await callBackground({
    type: "test",
    baseUrl: baseUrl,
    apiKey: $("fGwApiKey").value.trim(),
    model: gwDraftModels.length ? gwDraftModels[0].id : ""
  });
  btn.disabled = false;
  btn.textContent = "测试连接";
  $("gwTestResult").textContent = (res.ok ? "✅ " : "❌ ") + (res.message || "");
}

function validateGatewayForm() {
  var name = $("fGwName").value.trim();
  if (!name) return "请填写网关显示名称。";
  var baseUrl = gwCurrentBaseUrl();
  if (!originPattern(baseUrl)) {
    return "Base URL 不对，请填完整的接口地址，例如 https://api.deepseek.com/v1，内网网关填 http://内网地址:端口/v1。";
  }
  if (gwCurrentMode() === "custom") {
    var pid = $("fGwProviderId").value.trim();
    if (!/^[a-z0-9][a-z0-9-]*$/.test(pid)) {
      return "Provider ID 只能用小写字母、数字和连字符，且以字母或数字开头。";
    }
    var dup = gateways.some(function (g) {
      return g.id !== editingGatewayId && g.presetId === "custom" && g.providerId === pid;
    });
    if (dup) return "Provider ID「" + pid + "」已经被别的网关用了，换一个。";
  }
  return null;
}

// 保存网关表单，成功返回网关对象，失败返回 null（错误已显示）
async function saveGatewayForm() {
  var err = validateGatewayForm();
  if (err) { showGatewayError(err); return null; }
  $("gwEditError").classList.add("hidden");

  var baseUrl = gwCurrentBaseUrl();
  var granted = await ensureHostPermission(baseUrl);
  if (!granted) {
    showGatewayError("没有获得访问 " + baseUrl + " 的权限，浏览器无法请求该接口。请在权限弹窗里点允许后重试保存。");
    return null;
  }

  var mode = gwCurrentMode();
  var data = {
    name: $("fGwName").value.trim(),
    presetId: mode === "preset" ? $("fGwPreset").value : "custom",
    providerId: mode === "custom" ? $("fGwProviderId").value.trim() : "",
    baseUrl: baseUrl,
    protocol: "openai-completions",
    apiKey: $("fGwApiKey").value.trim(),
    models: gwDraftModels.map(function (m) { return { id: m.id, source: m.source }; })
  };

  var gateway;
  if (editingGatewayId && gatewayById(editingGatewayId)) {
    gateway = gatewayById(editingGatewayId);
    Object.assign(gateway, data);
  } else {
    gateway = Object.assign({ id: uid("gw") }, data);
    gateways.push(gateway);
    editingGatewayId = gateway.id;
  }
  saveState();
  renderGatewayList();
  renderMemberList(); // 网关改名后成员摘要跟着变
  return gateway;
}

async function saveGateway() {
  var gateway = await saveGatewayForm();
  if (!gateway) return;
  showView("settingsView");
  toast("已保存网关 " + gateway.name + "，立即生效");
}

async function addModelAsMember(modelId) {
  var gateway = await saveGatewayForm();
  if (!gateway) return;
  var member = memberFromModel(gateway, modelId, members);
  members.push(member);
  saveState();
  renderMemberRow();
  renderMemberList();
  toast("已把模型 " + modelId + " 加为成员「" + member.name + "」");
  openMemberEdit(member.id);
}

// ---------- 成员编辑 ----------
var MANUAL_MODEL_VALUE = "__manual__";

function syncMemberModelOptions(selectedModel) {
  var gateway = gatewayById($("fMemberGateway").value);
  var select = $("fMemberModel");
  select.innerHTML = "";
  var models = gateway ? (gateway.models || []) : [];
  models.forEach(function (m) {
    var opt = document.createElement("option");
    opt.value = m.id;
    opt.textContent = m.id + (m.source === "manual" ? "（手动添加）" : "");
    select.appendChild(opt);
  });
  var manualOpt = document.createElement("option");
  manualOpt.value = MANUAL_MODEL_VALUE;
  manualOpt.textContent = "✏️ 手动填写模型名称…";
  select.appendChild(manualOpt);

  var inList = models.some(function (m) { return m.id === selectedModel; });
  if (selectedModel && inList) {
    select.value = selectedModel;
    $("fMemberModelManual").value = "";
  } else if (selectedModel) {
    select.value = MANUAL_MODEL_VALUE;
    $("fMemberModelManual").value = selectedModel;
  } else {
    select.value = models.length ? models[0].id : MANUAL_MODEL_VALUE;
    $("fMemberModelManual").value = "";
  }
  syncManualModelField();
}

function syncManualModelField() {
  var manual = $("fMemberModel").value === MANUAL_MODEL_VALUE;
  $("manualModelField").classList.toggle("hidden", !manual);
}

function currentMemberModel() {
  return $("fMemberModel").value === MANUAL_MODEL_VALUE
    ? $("fMemberModelManual").value.trim()
    : $("fMemberModel").value;
}

function openMemberEdit(memberId, presetGatewayId) {
  if (!gateways.length) {
    toast("先添加一个网关，再添加成员");
    openGatewayEdit(null);
    return;
  }
  editingMemberId = memberId;
  var m = memberId ? memberById(memberId) : null;
  $("memberEditTitle").textContent = m ? ("编辑成员 · " + m.name) : "添加成员";

  $("fName").value = m ? m.name : "";
  $("fEmoji").value = m ? (m.avatar || "🤖") : "🤖";
  $("fColor").value = m ? (m.color || "#4f7cff") : "#4f7cff";
  $("fEnabled").checked = m ? !!m.enabled : true;
  $("fPersona").value = m ? (m.persona || "") : "";

  var gwSelect = $("fMemberGateway");
  gwSelect.innerHTML = "";
  gateways.forEach(function (gw) {
    var opt = document.createElement("option");
    opt.value = gw.id;
    opt.textContent = gw.name + "（" + (gw.models || []).length + " 个模型）";
    gwSelect.appendChild(opt);
  });
  var targetGatewayId = m && gatewayById(m.gatewayId) ? m.gatewayId
    : (presetGatewayId && gatewayById(presetGatewayId) ? presetGatewayId : gateways[0].id);
  gwSelect.value = targetGatewayId;
  syncMemberModelOptions(m ? m.model : "");

  var temp = m && typeof m.temperature === "number" ? m.temperature : 0.7;
  $("fTemperature").value = temp;
  $("tempValue").textContent = Number(temp).toFixed(1);
  $("memberEditError").classList.add("hidden");

  showView("memberEditView");
}

function showMemberError(text) {
  var el = $("memberEditError");
  el.textContent = text;
  el.classList.remove("hidden");
}

async function saveMember() {
  var name = $("fName").value.trim();
  if (!name) { showMemberError("请填写成员名字。"); return; }
  if (name === "所有人" || name === "群主") {
    showMemberError("成员名字不能叫「" + name + "」，会和 @ 指令冲突。");
    return;
  }
  var dup = members.some(function (m) { return m.name === name && m.id !== editingMemberId; });
  if (dup) { showMemberError("已经有成员叫「" + name + "」了，换个名字吧（@ 时会分不清）。"); return; }

  var gateway = gatewayById($("fMemberGateway").value);
  if (!gateway) { showMemberError("请先选择一个网关。"); return; }
  var model = currentMemberModel();
  if (!model) { showMemberError("请选择模型，或手动填写模型名称。"); return; }
  $("memberEditError").classList.add("hidden");

  var granted = await ensureHostPermission(gateway.baseUrl);
  if (!granted) {
    showMemberError("没有获得访问 " + gateway.baseUrl + " 的权限，浏览器无法请求该接口。请在权限弹窗里点允许后重试保存。");
    return;
  }

  // 手动填的模型自动收进网关模型列表，下次直接选
  var merged = addManualModel(gateway.models || [], model);
  if (merged.added) {
    gateway.models = merged.models;
    renderGatewayList();
  }

  var data = {
    name: name,
    avatar: $("fEmoji").value.trim() || "🤖",
    color: $("fColor").value || "#4f7cff",
    enabled: $("fEnabled").checked,
    persona: $("fPersona").value.trim(),
    gatewayId: gateway.id,
    model: model,
    temperature: Number($("fTemperature").value)
  };

  if (editingMemberId && memberById(editingMemberId)) {
    Object.assign(memberById(editingMemberId), data);
  } else {
    data.id = uid("m");
    members.push(data);
  }
  saveState();
  renderMemberRow();
  renderMemberList();
  showView("settingsView");
  toast("已保存 " + data.name + "，立即生效");
}

// ---------- 导出 / 导入 ----------
function exportConfig() {
  if (!confirm("导出的文件包含 API 密钥，确定导出吗？请妥善保管，不要发给别人。")) return;
  var payload = {
    app: "ai-group-chat",
    version: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    gateways: gateways,
    members: members,
    chatSettings: chatSettings
  };
  var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  var url = URL.createObjectURL(blob);
  var a = document.createElement("a");
  a.href = url;
  a.download = "ai-group-chat-config.json";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  toast("配置已导出");
}

function sanitizeGateway(raw, index) {
  if (!raw || typeof raw !== "object" || !raw.name || !raw.baseUrl) {
    throw new Error("第 " + (index + 1) + " 个网关配置不完整（缺名称/Base URL）");
  }
  var models = [];
  if (Array.isArray(raw.models)) {
    raw.models.forEach(function (m) {
      var id = typeof m === "string" ? m : (m && m.id ? String(m.id) : "");
      id = id.trim();
      if (!id) return;
      var source = m && m.source === "fetched" ? "fetched" : "manual";
      if (!models.some(function (x) { return x.id === id; })) {
        models.push({ id: id, source: source });
      }
    });
  }
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : uid("gw"),
    name: String(raw.name),
    presetId: typeof raw.presetId === "string" && raw.presetId ? raw.presetId : "custom",
    providerId: String(raw.providerId || ""),
    baseUrl: String(raw.baseUrl),
    protocol: "openai-completions",
    apiKey: String(raw.apiKey || ""),
    models: models
  };
}

function sanitizeMember(raw, index, gatewayIds) {
  if (!raw || typeof raw !== "object" || !raw.name || !raw.gatewayId || !raw.model) {
    throw new Error("第 " + (index + 1) + " 个成员配置不完整（缺名字/网关/模型）");
  }
  if (gatewayIds.indexOf(raw.gatewayId) === -1) {
    throw new Error("成员「" + raw.name + "」引用的网关不在导入文件里");
  }
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : uid("m"),
    name: String(raw.name),
    avatar: String(raw.avatar || raw.emoji || "🤖"),
    color: String(raw.color || "#4f7cff"),
    persona: String(raw.persona || ""),
    gatewayId: String(raw.gatewayId),
    model: String(raw.model),
    temperature: typeof raw.temperature === "number" ? raw.temperature : 0.7,
    enabled: !!raw.enabled
  };
}

// 解析导入文件：支持新版（gateways+members）和旧版 v1（members 自带 provider 配置）
function parseImportData(data) {
  if (data && Array.isArray(data.gateways) && Array.isArray(data.members)) {
    var newGateways = data.gateways.map(sanitizeGateway);
    var ids = newGateways.map(function (g) { return g.id; });
    if (new Set(ids).size !== ids.length) throw new Error("导入文件里有重复的网关 ID");
    var newMembers = data.members.map(function (m, i) { return sanitizeMember(m, i, ids); });
    return {
      gateways: newGateways,
      members: newMembers,
      migrated: false,
      chatSettings: data.chatSettings ? normalizeChatSettings(data.chatSettings) : null
    };
  }
  var list = Array.isArray(data) ? data : (data && data.members);
  if (Array.isArray(list) && list.length && list.some(isV1Member)) {
    list.forEach(function (m, i) {
      if (!m || typeof m !== "object" || !m.name || !m.baseUrl || !m.model) {
        throw new Error("第 " + (i + 1) + " 个成员配置不完整（缺名字/Base URL/模型）");
      }
    });
    var migrated = migrateV1Members(list);
    return { gateways: migrated.gateways, members: migrated.members, migrated: true, chatSettings: null };
  }
  throw new Error("文件里没有可导入的网关/成员配置");
}

function importConfig(file) {
  var reader = new FileReader();
  reader.onload = function () {
    try {
      var data = JSON.parse(String(reader.result || ""));
      var parsed = parseImportData(data);
      if (!confirm("导入将覆盖现在的 " + gateways.length + " 个网关和 " + members.length +
          " 个成员配置，确定吗？")) return;
      gateways = parsed.gateways;
      members = parsed.members;
      if (parsed.chatSettings) chatSettings = parsed.chatSettings;
      saveState();
      renderMemberRow();
      renderSettings();
      updateComposerHint();
      toast("导入成功，共 " + gateways.length + " 个网关、" + members.length + " 个成员" +
        (parsed.migrated ? "（旧版配置已自动迁移）" : ""));
    } catch (e) {
      toast("导入失败：" + (e.message || "文件格式不对"));
    }
  };
  reader.readAsText(file);
}

// ---------- 事件绑定 ----------
function bindEvents() {
  var input = $("inputBox");

  $("btnSend").addEventListener("click", sendMessage);
  $("btnStop").addEventListener("click", stopAll);
  $("btnQuotePage").addEventListener("click", function () { quoteCurrentPage("page"); });
  $("btnQuoteSelection").addEventListener("click", function () { quoteCurrentPage("selection"); });
  $("btnRemoveAttachment").addEventListener("click", function () {
    pendingAttachment = null;
    renderAttachmentChip();
    $("inputBox").focus();
  });
  $("btnRemoveQuote").addEventListener("click", function () {
    pendingQuote = null;
    renderQuoteChip();
    $("inputBox").focus();
  });

  // 群聊回复设置（改完立即保存生效）
  $("selReplyMode").addEventListener("change", function () {
    chatSettings.replyMode = $("selReplyMode").value;
    chatSettings = normalizeChatSettings(chatSettings);
    saveState();
    updateComposerHint();
    toast("回复模式已保存，立即生效");
  });
  $("selMultiReply").addEventListener("change", function () {
    chatSettings.multiReply = $("selMultiReply").value;
    chatSettings = normalizeChatSettings(chatSettings);
    saveState();
    toast("多人回复方式已保存，立即生效");
  });

  input.addEventListener("input", showMentionPopup);
  input.addEventListener("click", showMentionPopup);
  input.addEventListener("blur", function () {
    setTimeout(hideMentionPopup, 150);
  });
  input.addEventListener("keydown", function (e) {
    if (mentionState.open) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        mentionState.active = (mentionState.active + 1) % mentionState.items.length;
        renderMentionPopup();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        mentionState.active =
          (mentionState.active - 1 + mentionState.items.length) % mentionState.items.length;
        renderMentionPopup();
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        chooseMention(mentionState.active);
        return;
      }
      if (e.key === "Escape") {
        hideMentionPopup();
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendMessage();
    }
  });

  $("btnSettings").addEventListener("click", function () {
    renderSettings();
    showView("settingsView");
  });
  $("btnBack").addEventListener("click", function () { showView("chatView"); });
  $("btnClear").addEventListener("click", function () {
    if (!messages.length) { toast("已经是空的了"); return; }
    if (!confirm("确定清空全部聊天记录吗？")) return;
    messages = [];
    saveState();
    renderMessages();
    toast("聊天记录已清空");
  });

  // 网关
  $("btnAddGateway").addEventListener("click", function () { openGatewayEdit(null); });
  $("btnCancelGateway").addEventListener("click", function () {
    renderSettings();
    showView("settingsView");
  });
  $("btnSaveGateway").addEventListener("click", saveGateway);
  $("gwModePreset").addEventListener("change", syncGatewaySections);
  $("gwModeCustom").addEventListener("change", syncGatewaySections);
  $("fGwPreset").addEventListener("change", function () { syncGatewayPreset(true); });
  $("btnGwToggleKey").addEventListener("click", function () {
    var field = $("fGwApiKey");
    var show = field.type === "password";
    field.type = show ? "text" : "password";
    $("btnGwToggleKey").textContent = show ? "隐藏" : "显示";
  });
  $("btnGwFetchModels").addEventListener("click", fetchGatewayModels);
  $("btnGwTest").addEventListener("click", testGateway);
  $("btnAddManualModel").addEventListener("click", addManualModelFromInput);
  $("fManualModel").addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      addManualModelFromInput();
    }
  });
  $("gwModelSearch").addEventListener("input", renderGatewayModels);

  // 成员
  $("btnAddMember").addEventListener("click", function () { openMemberEdit(null); });
  $("btnCancelMember").addEventListener("click", function () {
    renderSettings();
    showView("settingsView");
  });
  $("btnSaveMember").addEventListener("click", saveMember);
  $("fMemberGateway").addEventListener("change", function () {
    syncMemberModelOptions("");
  });
  $("fMemberModel").addEventListener("change", syncManualModelField);
  $("fTemperature").addEventListener("input", function () {
    $("tempValue").textContent = Number($("fTemperature").value).toFixed(1);
  });

  // 备份
  $("btnExport").addEventListener("click", exportConfig);
  $("btnImport").addEventListener("click", function () { $("importFile").click(); });
  $("importFile").addEventListener("change", function () {
    if ($("importFile").files && $("importFile").files[0]) {
      importConfig($("importFile").files[0]);
    }
    $("importFile").value = "";
  });
}

// ---------- 初始化 ----------
function init() {
  var presetSelect = $("fGwPreset");
  PRESETS.forEach(function (p) {
    var opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = p.name;
    presetSelect.appendChild(opt);
  });
  bindEvents();
  loadState().then(function () {
    renderMemberRow();
    renderMessages();
    updateComposerHint();
    showView("chatView");
    $("inputBox").focus();
  });
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", init);
}

// Node 逻辑测试用（浏览器里不存在 module，不影响运行）
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    PRESETS: PRESETS,
    presetById: presetById,
    mergeFetchedModels: mergeFetchedModels,
    addManualModel: addManualModel,
    uniqueMemberName: uniqueMemberName,
    memberFromModel: memberFromModel,
    defaultChatSettings: defaultChatSettings,
    normalizeChatSettings: normalizeChatSettings,
    parseMentions: parseMentions,
    findDisabledMention: findDisabledMention,
    resolveReplyTargets: resolveReplyTargets,
    parseTargetMembers: parseTargetMembers,
    ANTI_REPEAT_GENERAL: ANTI_REPEAT_GENERAL,
    sequentialInstruction: sequentialInstruction,
    buildSystemPrompt: buildSystemPrompt,
    QUOTE_TEXT_LIMIT: QUOTE_TEXT_LIMIT,
    quoteExcerpt: quoteExcerpt,
    makeQuote: makeQuote,
    formatQuoteBlock: formatQuoteBlock,
    quoteChipLabel: quoteChipLabel,
    PAGE_TEXT_LIMIT: PAGE_TEXT_LIMIT,
    cleanPageText: cleanPageText,
    classifyPageUrl: classifyPageUrl,
    formatAttachmentBlock: formatAttachmentBlock,
    defaultQuotePrompt: defaultQuotePrompt,
    composeUserContent: composeUserContent,
    attachmentChipLabel: attachmentChipLabel,
    originPattern: originPattern,
    migrateV1Members: migrateV1Members,
    seedData: seedData,
    parseImportData: parseImportData,
    renderMarkdown: renderMarkdown
  };
}
