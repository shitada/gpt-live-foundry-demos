(() => {
  const aiLauncher = document.getElementById("aiLauncher");
  const aiPanel = document.getElementById("aiPanel");
  const openAiPanelBtn = document.getElementById("openAiPanelBtn");
  const minimizeAiPanelBtn = document.getElementById("minimizeAiPanelBtn");
  const startScreenVoiceBtn = document.getElementById("startScreenVoiceBtn");
  const startVoiceOnlyBtn = document.getElementById("startVoiceOnlyBtn");
  const aiIdleControls = document.getElementById("aiIdleControls");
  const aiActiveControls = document.getElementById("aiActiveControls");
  const aiStatusText = document.getElementById("aiStatusText");
  const harukaAvatarRing = document.getElementById("harukaAvatarRing");
  const voiceSelect = document.getElementById("voiceSelect");
  const screenPreviewWrap = document.getElementById("screenPreviewWrap");
  const screenPreview = document.getElementById("screenPreview");
  const toggleMuteBtn = document.getElementById("toggleMuteBtn");
  const toggleScreenBtn = document.getElementById("toggleScreenBtn");
  const endSessionBtn = document.getElementById("endSessionBtn");
  const transcriptList = document.getElementById("transcriptList");
  const aiErrorBox = document.getElementById("aiErrorBox");
  const remoteAudio = document.getElementById("remoteAudio");
  const thinkingBanner = document.getElementById("thinkingBanner");
  const thinkingText = document.getElementById("thinkingText");

  let pc = null;
  let dataChannel = null;
  let micStream = null;
  let screenStream = null;
  let videoTransceiver = null;
  let isMuted = false;
  let isSessionActive = false;
  let currentAssistantMsgEl = null;
  let currentUserMsgEl = null;
  let speakingTimer = null;
  let delegationBridgeTimer = null;
  let delegationSlowTimer = null;
  let lastContextSentAt = 0;
  let eventSeq = 1;
  let pendingToolOutputs = [];
  const handledCallIds = new Set();

  function logToServer(level, message, detail = null) {
    fetch("/api/client-log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ level, message, detail }),
    }).catch(() => {});
  }

  function clearDelegationTimers() {
    clearTimeout(delegationBridgeTimer);
    clearTimeout(delegationSlowTimer);
  }

  function startDelegationBridge() {
    clearDelegationTimers();
    // If Haruka hasn't spoken within 1.2s after delegation begins, prompt a warm brief verbal bridge
    delegationBridgeTimer = setTimeout(() => {
      if (!isSessionActive) return;
      sendEvent({
        type: "session.commentary.append",
        delegation_id: null,
        content: "今グラフとデータを操作・確認しているので、『はい、今グラフを切り替えていますね。少々お待ちください』と短くやさしく一言だけ声をかけてください。",
      });
    }, 1200);
    // If still working after 5.5s, follow up once more
    delegationSlowTimer = setTimeout(() => {
      if (!isSessionActive) return;
      sendEvent({
        type: "session.commentary.append",
        delegation_id: null,
        content: "もう少しで結果が出るので、『もう少しで反映されますからね』と軽く一言だけ繋いでください。",
      });
    }, 5500);
  }

  function nextEventId(prefix = "evt") {
    eventSeq += 1;
    return `${prefix}_${Date.now()}_${eventSeq}`;
  }

  function showError(msg) {
    if (!msg) {
      aiErrorBox.classList.add("hidden");
      aiErrorBox.textContent = "";
      return;
    }
    aiErrorBox.textContent = msg;
    aiErrorBox.classList.remove("hidden");
  }

  function setStatus(text, mode = "idle") {
    aiStatusText.textContent = text;
    harukaAvatarRing.classList.remove("speaking", "listening");
    if (mode === "speaking") harukaAvatarRing.classList.add("speaking");
    if (mode === "listening") harukaAvatarRing.classList.add("listening");
  }

  function setThinking(active, text = "📊 グラフ操作・データ分析中…") {
    if (active) {
      thinkingText.textContent = text;
      thinkingBanner.classList.remove("hidden");
    } else {
      thinkingBanner.classList.add("hidden");
    }
  }

  function appendLog(cls, text) {
    const row = document.createElement("div");
    row.className = `msg-row ${cls}`;
    row.textContent = text;
    transcriptList.appendChild(row);
    transcriptList.scrollTop = transcriptList.scrollHeight;
  }

  function appendDelta(role, delta) {
    if (!delta) return;
    if (role === "assistant") {
      currentUserMsgEl = null;
      if (!currentAssistantMsgEl) {
        currentAssistantMsgEl = document.createElement("div");
        currentAssistantMsgEl.className = "msg-row assistant";
        currentAssistantMsgEl.textContent = "ハルカ: ";
        transcriptList.appendChild(currentAssistantMsgEl);
      }
      currentAssistantMsgEl.textContent += delta;
      clearTimeout(delegationBridgeTimer);
      setStatus("ハルカがお話し中…（割り込みOK）", "speaking");
      clearTimeout(speakingTimer);
      speakingTimer = setTimeout(() => {
        if (isSessionActive) {
          setStatus(screenStream ? "画面共有中・話しかけてください" : "音声通話中・話しかけてください", "listening");
        }
      }, 1500);
    } else {
      currentAssistantMsgEl = null;
      if (!currentUserMsgEl) {
        currentUserMsgEl = document.createElement("div");
        currentUserMsgEl.className = "msg-row user";
        currentUserMsgEl.textContent = "あなた: ";
        transcriptList.appendChild(currentUserMsgEl);
      }
      currentUserMsgEl.textContent += delta;
    }
    transcriptList.scrollTop = transcriptList.scrollHeight;
  }

  function sendEvent(payload) {
    if (dataChannel && dataChannel.readyState === "open") {
      dataChannel.send(JSON.stringify(payload));
    }
  }

  function executeFunctionCallItem(item) {
    const { call_id: callId, name, arguments: rawArgs } = item;
    if (!callId || handledCallIds.has(callId)) return;
    handledCallIds.add(callId);

    let parsedArgs = {};
    try {
      parsedArgs = rawArgs ? JSON.parse(rawArgs) : {};
    } catch (_) {}

    setThinking(true, `✨ グラフ操作中: ${name}`);
    appendLog("tool", `✨ AI操作: ${name}(${JSON.stringify(parsedArgs)})`);
    logToServer("info", `Tool executed: ${name}`, { callId, parsedArgs });

    const result = window.biDashboard
      ? window.biDashboard.executeTool(name, parsedArgs)
      : { ok: false, error: "Dashboard unavailable" };

    // Queue output to flush right after response.completed so call_id is guaranteed committed
    pendingToolOutputs.push({ callId, output: JSON.stringify(result) });
  }

  function flushPendingToolOutputs() {
    if (!pendingToolOutputs.length) return;
    const toSend = pendingToolOutputs.splice(0, pendingToolOutputs.length);
    for (const entry of toSend) {
      sendEvent({
        type: "response.item.create",
        event_id: nextEventId("fn_out"),
        item: {
          type: "function_call_output",
          call_id: entry.callId,
          output: entry.output,
        },
      });
    }
    sendEvent({
      type: "response.create",
      event_id: nextEventId("fn_cont"),
    });
  }

  async function requestScreenStream() {
    return navigator.mediaDevices.getDisplayMedia({
      video: {
        displaySurface: "browser",
        frameRate: { ideal: 2, max: 5 },
      },
      audio: false,
      preferCurrentTab: true,
      selfBrowserSurface: "include",
    });
  }

  function attachScreenUI(stream) {
    screenStream = stream;
    screenPreview.srcObject = stream;
    screenPreviewWrap.classList.remove("hidden");
    toggleScreenBtn.textContent = "🖥️ 画面共有中";
    toggleScreenBtn.classList.add("active");
    const track = stream.getVideoTracks()[0];
    if (track) track.addEventListener("ended", () => stopScreenOnly());
  }

  async function stopScreenOnly() {
    if (screenStream) {
      screenStream.getTracks().forEach((t) => t.stop());
      screenStream = null;
    }
    if (videoTransceiver?.sender) {
      try { await videoTransceiver.sender.replaceTrack(null); } catch (_) {}
    }
    screenPreview.srcObject = null;
    screenPreviewWrap.classList.add("hidden");
    toggleScreenBtn.textContent = "🖥️ 画面共有OFF";
    toggleScreenBtn.classList.remove("active");
    if (isSessionActive) setStatus("音声通話中・話しかけてください", "listening");
  }

  async function startSession({ withScreen }) {
    showError("");
    startScreenVoiceBtn.disabled = true;
    startVoiceOnlyBtn.disabled = true;
    setStatus("接続しています…");

    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });

      if (withScreen) {
        try {
          const stream = await requestScreenStream();
          attachScreenUI(stream);
        } catch (err) {
          console.warn("Screen share skipped:", err);
          appendLog("system", "画面共有がキャンセルされたため音声のみで開始します。");
        }
      }

      pc = new RTCPeerConnection();
      for (const track of micStream.getAudioTracks()) {
        pc.addTrack(track, micStream);
      }

      const initialVideoTrack = screenStream?.getVideoTracks()[0] || null;
      videoTransceiver = initialVideoTrack
        ? pc.addTransceiver(initialVideoTrack, { direction: "sendonly", streams: [screenStream] })
        : pc.addTransceiver("video", { direction: "sendonly" });

      pc.ontrack = (event) => {
        remoteAudio.srcObject = event.streams[0] || new MediaStream([event.track]);
        remoteAudio.play().catch(() => {});
      };

      pc.onconnectionstatechange = () => {
        if (pc && (pc.connectionState === "failed" || pc.connectionState === "disconnected")) {
          showError("WebRTC 接続が切断されました。");
          cleanup();
        }
      };

      dataChannel = pc.createDataChannel("oai-events");
      dataChannel.addEventListener("open", () => {
        isSessionActive = true;
        setStatus(screenStream ? "画面共有中・話しかけてください" : "音声通話中・話しかけてください", "listening");
        appendLog("system", "ハルカと接続しました！声でグラフ操作を依頼できます。");
        sendEvent({
          type: "session.commentary.append",
          delegation_id: null,
          content: "接続されました。『こんにちは、AIデータアナリストのハルカです。画面を見ながらグラフの切り替えや絞り込みもお手伝いできますよ。まず11月の急落から見てみますか？』と短く自然に挨拶してください。",
        });
      });

      dataChannel.addEventListener("message", (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "session.output_transcript.delta") {
            appendDelta("assistant", msg.delta);
          } else if (msg.type === "session.input_transcript.delta") {
            appendDelta("user", msg.delta);
          } else if (msg.type === "session.delegation.created") {
            pendingToolOutputs = [];
            setThinking(true, "📊 分析・グラフ操作を準備中…");
            startDelegationBridge();
          } else if (msg.type === "response.event") {
            const inner = msg.event;
            if (inner?.type === "response.output_item.done" && inner.item?.type === "function_call") {
              executeFunctionCallItem(inner.item);
            } else if (inner?.type === "response.completed") {
              if (pendingToolOutputs.length > 0) {
                flushPendingToolOutputs();
              } else {
                clearDelegationTimers();
                setThinking(false);
              }
            } else if (inner?.type === "response.failed" || inner?.type === "response.cancelled") {
              pendingToolOutputs = [];
              clearDelegationTimers();
              setThinking(false);
              logToServer("warn", `Delegation response ${inner.type}`, inner);
            }
          } else if (msg.type === "error") {
            pendingToolOutputs = [];
            clearDelegationTimers();
            setThinking(false);
            const errMsg = msg.error?.message || JSON.stringify(msg);
            logToServer("error", "GPT-Live dataChannel error", msg);
            showError(`GPT-Live エラー: ${errMsg}`);
          }
        } catch (_) {}
      });

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (pc.iceGatheringState !== "complete") {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 4000);
          pc.addEventListener("icegatheringstatechange", function onIce() {
            if (pc.iceGatheringState === "complete") {
              clearTimeout(timer);
              pc.removeEventListener("icegatheringstatechange", onIce);
              resolve();
            }
          });
        });
      }

      const dashboardSummary = window.biDashboard ? window.biDashboard.getSummary() : "";
      const res = await fetch("/api/live/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sdp: pc.localDescription.sdp,
          voice: voiceSelect.value,
          dashboardSummary,
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || errData.detail || `HTTP ${res.status}`);
      }

      const data = await res.json();
      await pc.setRemoteDescription({ type: "answer", sdp: data.sdp });

      aiIdleControls.classList.add("hidden");
      aiActiveControls.classList.remove("hidden");
      isMuted = false;
      toggleMuteBtn.textContent = "🎙️ ミュート";
      toggleMuteBtn.classList.remove("muted");
      if (!screenStream) {
        toggleScreenBtn.textContent = "🖥️ 画面共有OFF";
        toggleScreenBtn.classList.remove("active");
      }
    } catch (err) {
      console.error("BI session start error:", err);
      showError(`接続に失敗しました: ${err.message || err}`);
      cleanup();
    } finally {
      startScreenVoiceBtn.disabled = false;
      startVoiceOnlyBtn.disabled = false;
    }
  }

  function cleanup() {
    isSessionActive = false;
    clearTimeout(speakingTimer);
    clearDelegationTimers();
    pendingToolOutputs = [];
    handledCallIds.clear();
    setThinking(false);
    if (dataChannel) {
      try {
        if (dataChannel.readyState === "open") dataChannel.send(JSON.stringify({ type: "session.close" }));
        dataChannel.close();
      } catch (_) {}
      dataChannel = null;
    }
    if (pc) {
      try { pc.close(); } catch (_) {}
      pc = null;
    }
    videoTransceiver = null;
    if (micStream) {
      micStream.getTracks().forEach((t) => t.stop());
      micStream = null;
    }
    if (screenStream) {
      screenStream.getTracks().forEach((t) => t.stop());
      screenStream = null;
    }
    screenPreview.srcObject = null;
    screenPreviewWrap.classList.add("hidden");
    remoteAudio.srcObject = null;
    currentAssistantMsgEl = null;
    currentUserMsgEl = null;
    aiActiveControls.classList.add("hidden");
    aiIdleControls.classList.remove("hidden");
    setStatus("待機中・声でグラフ操作できます", "idle");
  }

  openAiPanelBtn.addEventListener("click", () => {
    aiLauncher.classList.add("hidden");
    aiPanel.classList.remove("hidden");
  });

  minimizeAiPanelBtn.addEventListener("click", () => {
    aiPanel.classList.add("hidden");
    aiLauncher.classList.remove("hidden");
  });

  startScreenVoiceBtn.addEventListener("click", () => startSession({ withScreen: true }));
  startVoiceOnlyBtn.addEventListener("click", () => startSession({ withScreen: false }));
  endSessionBtn.addEventListener("click", () => {
    cleanup();
    transcriptList.innerHTML = "";
  });

  toggleMuteBtn.addEventListener("click", () => {
    if (!micStream) return;
    isMuted = !isMuted;
    micStream.getAudioTracks().forEach((t) => (t.enabled = !isMuted));
    sendEvent({ type: isMuted ? "session.input_audio.mute" : "session.input_audio.unmute" });
    toggleMuteBtn.textContent = isMuted ? "🔇 ミュート中" : "🎙️ ミュート";
    toggleMuteBtn.classList.toggle("muted", isMuted);
  });

  toggleScreenBtn.addEventListener("click", async () => {
    if (!isSessionActive) return;
    if (screenStream) {
      await stopScreenOnly();
      return;
    }
    try {
      const stream = await requestScreenStream();
      const track = stream.getVideoTracks()[0];
      if (track && videoTransceiver?.sender) {
        await videoTransceiver.sender.replaceTrack(track);
        attachScreenUI(stream);
        setStatus("画面共有中・話しかけてください", "listening");
      }
    } catch (_) {}
  });

  window.addEventListener("bi:state-changed", () => {
    if (!isSessionActive || !dataChannel || dataChannel.readyState !== "open") return;
    const now = Date.now();
    if (now - lastContextSentAt < 800) return;
    lastContextSentAt = now;
    const summary = window.biDashboard ? window.biDashboard.getSummary() : "";
    if (!summary) return;
    sendEvent({
      type: "session.thinking.append",
      delegation_id: null,
      content: `【ダッシュボード最新状態】\n${summary}`,
    });
  });

  window.addEventListener("beforeunload", cleanup);
})();
