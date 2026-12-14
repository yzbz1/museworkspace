"use strict";

// AI 群聊 —— 后台 Service Worker
// 职责：1) 点击工具栏图标打开侧边栏；2) 作为代理转发侧边栏的 API 请求
// （流式对话 / 获取模型列表 / 测试连接），避免页面上下文的 CORS 限制。

function enableSidePanel() {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch(function () { /* 旧版本浏览器忽略 */ });
  }
}
enableSidePanel();
chrome.runtime.onInstalled.addListener(enableSidePanel);

// ---------- 图标（内嵌 base64，源码不带图片文件，内网拷贝也能装）----------
var ICON_B64 = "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";
function setActionIcon() {
  try {
    var bin = atob(ICON_B64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var blob = new Blob([bytes], { type: "image/png" });
    createImageBitmap(blob).then(function (bmp) {
      var canvas = new OffscreenCanvas(128, 128);
      var ctx = canvas.getContext("2d");
      ctx.drawImage(bmp, 0, 0, 128, 128);
      return chrome.action.setIcon({ imageData: ctx.getImageData(0, 0, 128, 128) });
    }).catch(function () { /* 设置失败就用默认图标，不影响使用 */ });
  } catch (e) { /* 忽略 */ }
}
setActionIcon();
chrome.runtime.onInstalled.addListener(setActionIcon);


// ---------- 工具 ----------

function normalizeBaseUrl(baseUrl) {
  var u = String(baseUrl || "").trim();
  while (u.endsWith("/")) u = u.slice(0, -1);
  // 用户若误填了完整对话地址，自动去掉尾巴
  if (u.endsWith("/chat/completions")) u = u.slice(0, -"/chat/completions".length);
  if (u.endsWith("/models")) u = u.slice(0, -"/models".length);
  while (u.endsWith("/")) u = u.slice(0, -1);
  return u;
}

function authHeaders(apiKey) {
  var h = { "Content-Type": "application/json" };
  var key = String(apiKey || "").trim();
  if (key) h["Authorization"] = "Bearer " + key;
  return h;
}

function httpErrorMessage(status, bodyText) {
  var excerpt = String(bodyText || "").replace(/\s+/g, " ").trim().slice(0, 300);
  var hint = "";
  if (status === 401 || status === 403) hint = "（多半是 API 密钥不对或没权限）";
  else if (status === 404) hint = "（检查 Base URL 和模型名是否正确）";
  else if (status === 429) hint = "（请求太频繁或额度用完了，稍后再试）";
  else if (status >= 500) hint = "（服务商那边出问题了，稍后再试）";
  return "接口返回 HTTP " + status + hint + (excerpt ? "：" + excerpt : "");
}

function networkErrorMessage(err) {
  var detail = err && err.message ? err.message : String(err || "");
  return "连接失败：请检查 Base URL 是否写对、网络是否通畅，或公司网络/代理是否拦截了该域名。" +
    (detail ? "（" + detail + "）" : "");
}

// ---------- 流式对话 ----------

async function streamChat(port, msg, controllers) {
  var requestId = msg.requestId;
  var base = normalizeBaseUrl(msg.baseUrl);
  var controller = new AbortController();
  controllers.set(requestId, controller);

  function send(payload) {
    try { port.postMessage(payload); } catch (e) { /* 面板已关闭 */ }
  }

  try {
    var res = await fetch(base + "/chat/completions", {
      method: "POST",
      headers: authHeaders(msg.apiKey),
      body: JSON.stringify({
        model: msg.model,
        messages: msg.messages,
        temperature: typeof msg.temperature === "number" ? msg.temperature : 0.7,
        stream: true
      }),
      signal: controller.signal
    });

    if (!res.ok) {
      var errText = "";
      try { errText = await res.text(); } catch (e) { /* 忽略 */ }
      send({ type: "chat-error", requestId: requestId, message: httpErrorMessage(res.status, errText) });
      return;
    }

    if (!res.body || !res.body.getReader) {
      // 极少数环境没有流式读取能力，退化为一次性读取
      var data = await res.json().catch(function () { return null; });
      var content = data && data.choices && data.choices[0] && data.choices[0].message
        ? data.choices[0].message.content || "" : "";
      if (content) send({ type: "chat-delta", requestId: requestId, text: content });
      send({ type: "chat-done", requestId: requestId });
      return;
    }

    var reader = res.body.getReader();
    var decoder = new TextDecoder("utf-8");
    var buffer = "";
    var sawAny = false;

    while (true) {
      var chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      var lines = buffer.split("\n");
      buffer = lines.pop(); // 最后一行可能不完整，留到下次
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i].trim();
        if (!line || line.indexOf("data:") !== 0) continue;
        var payload = line.slice(5).trim();
        if (payload === "[DONE]") continue;
        try {
          var json = JSON.parse(payload);
          var delta = json.choices && json.choices[0] && json.choices[0].delta
            ? json.choices[0].delta.content : null;
          if (typeof delta === "string" && delta) {
            sawAny = true;
            send({ type: "chat-delta", requestId: requestId, text: delta });
          }
        } catch (e) { /* 单行解析失败就跳过，不中断整条流 */ }
      }
    }
    // 处理缓冲区里残留的最后一行
    var tail = buffer.trim();
    if (tail.indexOf("data:") === 0) {
      var tailPayload = tail.slice(5).trim();
      if (tailPayload && tailPayload !== "[DONE]") {
        try {
          var tailJson = JSON.parse(tailPayload);
          var tailDelta = tailJson.choices && tailJson.choices[0] && tailJson.choices[0].delta
            ? tailJson.choices[0].delta.content : null;
          if (typeof tailDelta === "string" && tailDelta) {
            sawAny = true;
            send({ type: "chat-delta", requestId: requestId, text: tailDelta });
          }
        } catch (e) { /* 忽略 */ }
      }
    }

    if (!sawAny) {
      send({ type: "chat-error", requestId: requestId, message: "接口没有返回内容，可能是模型名不对或该模型不支持流式输出。" });
      return;
    }
    send({ type: "chat-done", requestId: requestId });
  } catch (err) {
    if (err && err.name === "AbortError") {
      send({ type: "chat-aborted", requestId: requestId });
    } else {
      send({ type: "chat-error", requestId: requestId, message: networkErrorMessage(err) });
    }
  } finally {
    controllers.delete(requestId);
  }
}

// ---------- 获取模型列表 / 测试连接 ----------

async function fetchModels(baseUrl, apiKey) {
  var base = normalizeBaseUrl(baseUrl);
  var res = await fetch(base + "/models", {
    method: "GET",
    headers: authHeaders(apiKey)
  });
  if (!res.ok) {
    var errText = "";
    try { errText = await res.text(); } catch (e) { /* 忽略 */ }
    throw new Error(httpErrorMessage(res.status, errText));
  }
  var data = await res.json().catch(function () { return null; });
  var list = [];
  if (data && Array.isArray(data.data)) {
    list = data.data.map(function (m) { return m && m.id ? String(m.id) : ""; }).filter(Boolean);
  } else if (Array.isArray(data)) {
    list = data.map(function (m) {
      return typeof m === "string" ? m : (m && m.id ? String(m.id) : "");
    }).filter(Boolean);
  }
  return list;
}

async function handleModels(port, msg) {
  function send(payload) {
    try { port.postMessage(payload); } catch (e) { /* 面板已关闭 */ }
  }
  try {
    var models = await fetchModels(msg.baseUrl, msg.apiKey);
    send({ type: "models-result", requestId: msg.requestId, ok: true, models: models });
  } catch (err) {
    var message = err && err.message && err.message.indexOf("接口返回") === 0
      ? err.message : networkErrorMessage(err);
    send({ type: "models-result", requestId: msg.requestId, ok: false, message: message });
  }
}

async function handleTest(port, msg) {
  function send(payload) {
    try { port.postMessage(payload); } catch (e) { /* 面板已关闭 */ }
  }
  try {
    var models = await fetchModels(msg.baseUrl, msg.apiKey);
    var note = "连接成功，接口可用";
    if (models.length) note += "，共 " + models.length + " 个模型";
    var model = String(msg.model || "").trim();
    if (model && models.length && models.indexOf(model) === -1) {
      note += "；但列表里没找到模型「" + model + "」，请核对模型名";
    }
    send({ type: "test-result", requestId: msg.requestId, ok: true, message: note + "。" });
  } catch (err) {
    var message = err && err.message && err.message.indexOf("接口返回") === 0
      ? err.message : networkErrorMessage(err);
    send({
      type: "test-result", requestId: msg.requestId, ok: false,
      message: message + "（少数接口不支持列模型，但对话仍可能可用，可直接保存后发一条消息试试。）"
    });
  }
}

// ---------- Port 通道 ----------

chrome.runtime.onConnect.addListener(function (port) {
  if (port.name !== "ai-group-chat") return;
  var controllers = new Map();

  port.onMessage.addListener(function (msg) {
    if (!msg || !msg.type) return;
    if (msg.type === "chat") {
      streamChat(port, msg, controllers);
    } else if (msg.type === "abort") {
      var c = controllers.get(msg.requestId);
      if (c) c.abort();
    } else if (msg.type === "models") {
      handleModels(port, msg);
    } else if (msg.type === "test") {
      handleTest(port, msg);
    }
  });

  port.onDisconnect.addListener(function () {
    controllers.forEach(function (c) { try { c.abort(); } catch (e) { /* 忽略 */ } });
    controllers.clear();
  });
});
