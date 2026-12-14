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
