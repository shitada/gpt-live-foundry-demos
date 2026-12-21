(() => {
  const cameraVideo = document.getElementById("cameraVideo");
  const viewfinder = document.getElementById("viewfinder");
  const setupScreen = document.getElementById("setupScreen");
  const activeOverlays = document.getElementById("activeOverlays");
  const statusText = document.getElementById("statusText");
  const soraAvatar = document.getElementById("soraAvatar");
  const thinkingBadge = document.getElementById("thinkingBadge");
  const thinkingBadgeText = document.getElementById("thinkingBadgeText");
  const startCameraBtn = document.getElementById("startCameraBtn");
  const startVoiceOnlyBtn = document.getElementById("startVoiceOnlyBtn");
  const setupErrorBox = document.getElementById("setupErrorBox");
  const activeErrorBox = document.getElementById("activeErrorBox");
  const stepCard = document.getElementById("stepCard");
  const stepCardNum = document.getElementById("stepCardNum");
  const stepCardTitle = document.getElementById("stepCardTitle");
  const stepCardDetail = document.getElementById("stepCardDetail");
  const stepCardCaution = document.getElementById("stepCardCaution");
  const closeStepCardBtn = document.getElementById("closeStepCardBtn");
  const captionBox = document.getElementById("captionBox");
  const captionList = document.getElementById("captionList");
  const muteBtn = document.getElementById("muteBtn");
  const flipCamBtn = document.getElementById("flipCamBtn");
  const torchBtn = document.getElementById("torchBtn");
  const captionToggleBtn = document.getElementById("captionToggleBtn");
  const endBtn = document.getElementById("endBtn");
  const remoteAudio = document.getElementById("remoteAudio");

  let pc = null;
  let dataChannel = null;
  let micStream = null;
  let camStream = null;
  let videoTransceiver = null;
  let facingMode = "environment";
  let isMuted = false;
  let isTorchOn = false;
  let showCaptions = true;
  let isSessionActive = false;
  let currentAssistantEl = null;
  let currentUserEl = null;
  let speakingTimer = null;
  let bridgeTimer = null;
  let slowTimer = null;
  let eventSeq = 1;
  let pendingToolOutputs = [];
  const handledCallIds = new Set();

  // Render QR code on desktop so user can scan with iPhone immediately
  const qrBox = document.getElementById("qrCodeBox");
  if (qrBox && typeof window.QRCode === "function") {
    new window.QRCode(qrBox, {
      text: window.location.href,
      width: 108,
      height: 108,
      colorDark: "#0f172a",
      colorLight: "#ffffff",
    });
  }

  function nextEventId(prefix = "ac") {
    eventSeq += 1;
    return `${prefix}_${Date.now()}_${eventSeq}`;
  }

  function logToServer(level, message, detail = null) {
    fetch("/api/client-log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ level, message, detail }),
    }).catch(() => {});
  }

  function showError(msg, inCall = false) {
    const target = inCall ? activeErrorBox : setupErrorBox;
    if (!msg) {
      setupErrorBox.classList.add("hidden");
      activeErrorBox.classList.add("hidden");
      return;
    }
    target.textContent = msg;
    target.classList.remove("hidden");
  }

  function setStatus(text, mode = "idle") {
    statusText.textContent = text;
    soraAvatar.classList.remove("speaking", "listening");
    if (mode === "speaking") soraAvatar.classList.add("speaking");
    if (mode === "listening") soraAvatar.classList.add("listening");
  }

  function setThinking(active, text = "確認中…") {
    if (active) {
      thinkingBadgeText.textContent = text;
      thinkingBadge.classList.add("visible");
    } else {
      thinkingBadge.classList.remove("visible");
    }
  }

  function clearBridgeTimers() {
    clearTimeout(bridgeTimer);
    clearTimeout(slowTimer);
  }

  function startBridgeTimers() {
    clearBridgeTimers();
    bridgeTimer = setTimeout(() => {
      if (!isSessionActive) return;
      sendEvent({
        type: "session.commentary.append",
        delegation_id: null,
        content: "今エラーコードや手順を確認しているので、『はい、今すぐ確認していますね。少々お待ちください』と短くやさしく繋いでください。",
      });
    }, 1200);
    slowTimer = setTimeout(() => {
      if (!isSessionActive) return;
      sendEvent({
        type: "session.commentary.append",
        delegation_id: null,
        content: "もう少しで確認が終わるので、『あと少しでご案内できますからね』と一言だけ優しく繋いでください。",
      });
    }, 5500);
  }

  function appendCaption(role, text) {
    const row = document.createElement("div");
    row.className = `cap-row ${role}`;
    row.textContent = text;
    captionList.appendChild(row);
    captionBox.scrollTop = captionBox.scrollHeight;
  }

  function appendDelta(role, delta) {
    if (!delta) return;
    if (role === "assistant") {
      currentUserEl = null;
      clearTimeout(bridgeTimer);
      if (!currentAssistantEl) {
        currentAssistantEl = document.createElement("div");
        currentAssistantEl.className = "cap-row assistant";
        currentAssistantEl.textContent = "そら: ";
        captionList.appendChild(currentAssistantEl);
      }
      currentAssistantEl.textContent += delta;
      setStatus("そらがお話し中…（遮って質問OK）", "speaking");
      clearTimeout(speakingTimer);
      speakingTimer = setTimeout(() => {
        if (isSessionActive) {
          setStatus(camStream ? "カメラ共有中・話しかけてください" : "音声通話中・話しかけてください", "listening");
        }
      }, 1500);
    } else {
      currentAssistantEl = null;
      if (!currentUserEl) {
        currentUserEl = document.createElement("div");
        currentUserEl.className = "cap-row user";
        currentUserEl.textContent = "あなた: ";
        captionList.appendChild(currentUserEl);
      }
      currentUserEl.textContent += delta;
    }
    captionBox.scrollTop = captionBox.scrollHeight;
  }

  function sendEvent(payload) {
    if (dataChannel && dataChannel.readyState === "open") {
      dataChannel.send(JSON.stringify(payload));
    }
  }

  function displayStepCard({ stepNumber = 1, title = "", detail = "", caution = "" }) {
    stepCardNum.textContent = `STEP ${stepNumber}`;
    stepCardTitle.textContent = title;
    stepCardDetail.textContent = detail;
    if (caution) {
      stepCardCaution.textContent = `⚠️ ${caution}`;
      stepCardCaution.classList.remove("hidden");
    } else {
      stepCardCaution.classList.add("hidden");
    }
    stepCard.classList.remove("hidden");
  }

  function executeFunctionCallItem(item) {
    const { call_id: callId, name, arguments: rawArgs } = item;
    if (!callId || handledCallIds.has(callId)) return;
    handledCallIds.add(callId);

    let args = {};
    try {
      args = rawArgs ? JSON.parse(rawArgs) : {};
    } catch (_) {}

    logToServer("info", `AC tool called: ${name}`, { callId, args });
    let result = { ok: true };

    if (name === "lookup_ac_guide") {
      setThinking(true, "🔍 エラー・対処法を確認中…");
      result = window.lookupAcGuide ? window.lookupAcGuide(args) : { found: false };
    } else if (name === "show_step_card") {
      displayStepCard(args);
      result = { ok: true, displayed: true };
    } else {
      result = { ok: false, error: `Unknown tool: ${name}` };
    }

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

  async function openCameraStream(mode) {
    return navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: mode },
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 5, max: 15 },
      },
      audio: false,
    });
  }

  async function startSession({ withCamera }) {
    showError("");
    startCameraBtn.disabled = true;
    startVoiceOnlyBtn.disabled = true;
    setStatus("カメラと音声を準備しています…");

    // Unlock audio element playback on iOS Safari inside user gesture
    try {
      remoteAudio.muted = false;
      remoteAudio.play().catch(() => {});
    } catch (_) {}

    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      if (withCamera) {
        try {
          facingMode = "environment";
          camStream = await openCameraStream(facingMode);
          cameraVideo.srcObject = camStream;
          cameraVideo.classList.remove("hidden");
          viewfinder.classList.remove("hidden");
          await cameraVideo.play().catch(() => {});
        } catch (camErr) {
          console.warn("Camera open failed, continuing voice only:", camErr);
          appendCaption("system", "カメラを起動できなかったため音声のみで開始します。");
        }
      }

      pc = new RTCPeerConnection();
      for (const track of micStream.getAudioTracks()) {
        pc.addTrack(track, micStream);
      }

      const videoTrack = camStream?.getVideoTracks()[0] || null;
      videoTransceiver = videoTrack
        ? pc.addTransceiver(videoTrack, { direction: "sendonly", streams: [camStream] })
        : pc.addTransceiver("video", { direction: "sendonly" });

      pc.ontrack = (event) => {
        remoteAudio.srcObject = event.streams[0] || new MediaStream([event.track]);
        remoteAudio.play().catch((e) => console.warn("Audio play warning:", e));
      };

      pc.onconnectionstatechange = () => {
        if (pc && (pc.connectionState === "failed" || pc.connectionState === "disconnected")) {
          showError("通信が切断されました。もう一度開始してください。", true);
          cleanup();
        }
      };

      dataChannel = pc.createDataChannel("oai-events");
      dataChannel.addEventListener("open", () => {
        isSessionActive = true;
        setStatus(camStream ? "カメラ共有中・話しかけてください" : "音声通話中・話しかけてください", "listening");
        appendCaption("system", "そらと接続しました。リモコンや本体を映して話しかけてください。");
        sendEvent({
          type: "session.commentary.append",
          delegation_id: null,
          content: "接続されました。『こんにちは、エアコン案内担当のそらです。リモコンや本体を映しながら、今お困りのことを教えてくださいね』と短く優しく挨拶してください。",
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
            setThinking(true, "🔍 確認中…");
            startBridgeTimers();
          } else if (msg.type === "response.event") {
            const inner = msg.event;
            if (inner?.type === "response.output_item.done" && inner.item?.type === "function_call") {
              executeFunctionCallItem(inner.item);
            } else if (inner?.type === "response.completed") {
              if (pendingToolOutputs.length > 0) {
                flushPendingToolOutputs();
              } else {
                clearBridgeTimers();
                setThinking(false);
              }
            } else if (inner?.type === "response.failed" || inner?.type === "response.cancelled") {
              pendingToolOutputs = [];
              clearBridgeTimers();
              setThinking(false);
              logToServer("warn", `AC delegation ${inner.type}`, inner);
            }
          } else if (msg.type === "error") {
            pendingToolOutputs = [];
            clearBridgeTimers();
            setThinking(false);
            const errMsg = msg.error?.message || JSON.stringify(msg);
            logToServer("error", "AC dataChannel error", msg);
            showError(`エラー: ${errMsg}`, true);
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

      const acMode = document.querySelector('input[name="acMode"]:checked')?.value || "auto";
      const pace = document.querySelector('input[name="paceMode"]:checked')?.value || "slow";

      const res = await fetch("/api/live/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sdp: pc.localDescription.sdp,
          acMode,
          pace,
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || errData.detail || `HTTP ${res.status}`);
      }

      const data = await res.json();
      await pc.setRemoteDescription({ type: "answer", sdp: data.sdp });

      setupScreen.classList.add("hidden");
      activeOverlays.classList.remove("hidden");
      isMuted = false;
      isTorchOn = false;
      muteBtn.classList.remove("muted");
      torchBtn.classList.remove("active");
    } catch (err) {
      console.error("AC session start error:", err);
      showError(`接続に失敗しました: ${err.message || err}`, false);
      cleanup();
    } finally {
      startCameraBtn.disabled = false;
      startVoiceOnlyBtn.disabled = false;
    }
  }

  function cleanup() {
    isSessionActive = false;
    clearTimeout(speakingTimer);
    clearBridgeTimers();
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
    if (camStream) {
      camStream.getTracks().forEach((t) => t.stop());
      camStream = null;
    }
    cameraVideo.srcObject = null;
    cameraVideo.classList.add("hidden");
    viewfinder.classList.add("hidden");
    remoteAudio.srcObject = null;
    stepCard.classList.add("hidden");
    activeOverlays.classList.add("hidden");
    setupScreen.classList.remove("hidden");
    currentAssistantEl = null;
    currentUserEl = null;
    setStatus("待機中・カメラで映して相談できます", "idle");
  }

  // Controls
  startCameraBtn.addEventListener("click", () => startSession({ withCamera: true }));
  startVoiceOnlyBtn.addEventListener("click", () => startSession({ withCamera: false }));
  endBtn.addEventListener("click", () => {
    cleanup();
    captionList.innerHTML = "";
    showError("");
  });

  closeStepCardBtn.addEventListener("click", () => stepCard.classList.add("hidden"));

  muteBtn.addEventListener("click", () => {
    if (!micStream) return;
    isMuted = !isMuted;
    micStream.getAudioTracks().forEach((t) => (t.enabled = !isMuted));
    sendEvent({ type: isMuted ? "session.input_audio.mute" : "session.input_audio.unmute" });
    muteBtn.classList.toggle("muted", isMuted);
    muteBtn.querySelector(".dock-lbl").textContent = isMuted ? "ミュート中" : "ミュート";
  });

  flipCamBtn.addEventListener("click", async () => {
    if (!isSessionActive) return;
    try {
      const nextMode = facingMode === "environment" ? "user" : "environment";
      const newStream = await openCameraStream(nextMode);
      const newTrack = newStream.getVideoTracks()[0];
      if (newTrack && videoTransceiver?.sender) {
        await videoTransceiver.sender.replaceTrack(newTrack);
        if (camStream) camStream.getTracks().forEach((t) => t.stop());
        camStream = newStream;
        facingMode = nextMode;
        isTorchOn = false;
        torchBtn.classList.remove("active");
        cameraVideo.srcObject = camStream;
        cameraVideo.classList.remove("hidden");
        viewfinder.classList.remove("hidden");
        await cameraVideo.play().catch(() => {});
      }
    } catch (err) {
      showError("カメラを切り替えられませんでした。", true);
    }
  });

  torchBtn.addEventListener("click", async () => {
    const track = camStream?.getVideoTracks()[0];
    if (!track || typeof track.applyConstraints !== "function") {
      showError("この端末・ブラウザではライト制御に非対応です。", true);
      return;
    }
    try {
      isTorchOn = !isTorchOn;
      await track.applyConstraints({ advanced: [{ torch: isTorchOn }] });
      torchBtn.classList.toggle("active", isTorchOn);
    } catch (_) {
      isTorchOn = false;
      torchBtn.classList.remove("active");
      showError("このカメラではライト点灯に対応していません。", true);
    }
  });

  captionToggleBtn.addEventListener("click", () => {
    showCaptions = !showCaptions;
    captionBox.classList.toggle("hidden", !showCaptions);
    captionToggleBtn.classList.toggle("active", showCaptions);
    captionToggleBtn.querySelector(".dock-lbl").textContent = showCaptions ? "字幕ON" : "字幕OFF";
  });

  window.addEventListener("beforeunload", cleanup);
})();
