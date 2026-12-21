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
  const aoiAvatarRing = document.getElementById("aoiAvatarRing");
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

  let pc = null;
  let dataChannel = null;
  let micStream = null;
  let screenStream = null;
  let videoTransceiver = null;
  let isMuted = false;
  let isSessionActive = false;
  let lastContextSentAt = 0;
  let currentAssistantMsgEl = null;
  let currentUserMsgEl = null;
  let speakingTimer = null;
  let delegationHoldTimer = null;
  let activeDelegationId = null;

  function setDelegationThinking(active, delegationId = null) {
    clearTimeout(delegationHoldTimer);
    if (active) {
      activeDelegationId = delegationId;
      thinkingBanner.classList.remove("hidden");
      setStatus("詳しくお調べしています…", "listening");
      // If delegation takes >4 seconds, have Aoi give a reassuring verbal bridge
      delegationHoldTimer = setTimeout(() => {
        if (isSessionActive && activeDelegationId) {
          sendEvent({
            type: "session.commentary.append",
            delegation_id: null,
            content: "現在まだ確認中なので、お客様が不安にならないよう『今もう少しで確認できますからね。もし他にも気になっている項目があれば、先に教えていただいても大丈夫ですよ』と優しく短く繋いでください。",
          });
        }
      }, 4000);
    } else {
      activeDelegationId = null;
      thinkingBanner.classList.add("hidden");
      if (isSessionActive) {
        setStatus(screenStream ? "画面共有中・お話しできます" : "音声通話中・お話しできます", "listening");
      }
    }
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
    aoiAvatarRing.classList.remove("speaking", "listening");
    if (mode === "speaking") aoiAvatarRing.classList.add("speaking");
    if (mode === "listening") aoiAvatarRing.classList.add("listening");
  }

  function appendSystemLog(text) {
    const row = document.createElement("div");
    row.className = "msg-row system";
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
        currentAssistantMsgEl.textContent = "あおい: ";
        transcriptList.appendChild(currentAssistantMsgEl);
      }
      currentAssistantMsgEl.textContent += delta;
      setStatus("あおいがお話し中…（いつでも割り込めます）", "speaking");
      clearTimeout(speakingTimer);
      speakingTimer = setTimeout(() => {
        if (isSessionActive) {
          setStatus(screenStream ? "画面共有中・お話しできます" : "音声通話中・お話しできます", "listening");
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

  function sendCurrentContextQuietly() {
    if (!isSessionActive || !dataChannel || dataChannel.readyState !== "open") return;
    const now = Date.now();
    if (now - lastContextSentAt < 600) return;
    lastContextSentAt = now;
    const summary = typeof window.getInsuranceContextSummary === "function" ? window.getInsuranceContextSummary() : "";
    if (!summary) return;
    sendEvent({
      type: "session.thinking.append",
      delegation_id: null,
      content: `【画面の最新状態】\n${summary}`,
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

  function attachScreenStreamUI(stream) {
    screenStream = stream;
    screenPreview.srcObject = stream;
    screenPreviewWrap.classList.remove("hidden");
    toggleScreenBtn.textContent = "🖥️ 画面共有中";
    toggleScreenBtn.classList.add("active");

    const track = stream.getVideoTracks()[0];
    if (track) {
      track.addEventListener("ended", () => {
        stopScreenShareOnly();
      });
    }
  }

  async function stopScreenShareOnly() {
    if (screenStream) {
      screenStream.getTracks().forEach((t) => t.stop());
      screenStream = null;
    }
    if (videoTransceiver?.sender) {
      try {
        await videoTransceiver.sender.replaceTrack(null);
      } catch (_) {}
    }
    screenPreview.srcObject = null;
    screenPreviewWrap.classList.add("hidden");
    toggleScreenBtn.textContent = "🖥️ 画面共有OFF";
    toggleScreenBtn.classList.remove("active");
    if (isSessionActive) {
      setStatus("音声通話中・お話しできます", "listening");
      appendSystemLog("画面共有を停止しました（音声通話は継続中）");
    }
  }

  async function startSession({ withScreen }) {
    showError("");
    startScreenVoiceBtn.disabled = true;
    startVoiceOnlyBtn.disabled = true;
    setStatus("接続を準備しています…");

    try {
      // 1. Microphone
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      // 2. Screen share (optional if user cancels)
      if (withScreen) {
        try {
          const stream = await requestScreenStream();
          attachScreenStreamUI(stream);
        } catch (screenErr) {
          console.warn("Screen share cancelled or unavailable:", screenErr);
          appendSystemLog("画面共有はキャンセルされたため、音声のみで開始します。");
        }
      }

      // 3. RTCPeerConnection
      pc = new RTCPeerConnection();
      for (const track of micStream.getAudioTracks()) {
        pc.addTrack(track, micStream);
      }

      // Always negotiate a sendonly video transceiver so screen sharing can be toggled mid-call
      const initialVideoTrack = screenStream?.getVideoTracks()[0] || null;
      if (initialVideoTrack) {
        videoTransceiver = pc.addTransceiver(initialVideoTrack, {
          direction: "sendonly",
          streams: [screenStream],
        });
      } else {
        videoTransceiver = pc.addTransceiver("video", {
          direction: "sendonly",
        });
      }

      pc.ontrack = (event) => {
        remoteAudio.srcObject = event.streams[0] || new MediaStream([event.track]);
        remoteAudio.play().catch((err) => {
          console.warn("Audio autoplay blocked:", err);
        });
      };

      pc.onconnectionstatechange = () => {
        if (!pc) return;
        if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
          showError("WebRTC 接続が切断されました。もう一度接続をお試しください。");
          cleanupSession();
        }
      };

      // 4. Data channel for GPT-Live events
      dataChannel = pc.createDataChannel("oai-events");
      dataChannel.addEventListener("open", () => {
        isSessionActive = true;
        setStatus(screenStream ? "画面共有中・お話しできます" : "音声通話中・お話しできます", "listening");
        appendSystemLog("あおいと接続しました。どうぞ話しかけてください♪");

        // Trigger a friendly greeting
        sendEvent({
          type: "session.commentary.append",
          delegation_id: null,
          content: "お客様と接続されました。明るく安心感のある声で「こんにちは！保険コンシェルジュのあおいです。画面を一緒に見ながら進めますので、気になる項目があればいつでも話しかけてくださいね。」と短く挨拶してください。",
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
            setDelegationThinking(true, msg.delegation?.id || "pending");
            appendSystemLog("🔍 詳細を確認中…");
          } else if (msg.type === "response.event") {
            const innerType = msg.event?.type || "";
            if (innerType === "response.completed" || innerType === "response.failed" || innerType === "response.cancelled") {
              setDelegationThinking(false);
            }
          } else if (msg.type === "error") {
            setDelegationThinking(false);
            const errMsg = msg.error?.message || JSON.stringify(msg);
            showError(`GPT-Live エラー: ${errMsg}`);
          }
        } catch (_) {}
      });

      // 5. Create SDP offer and wait for ICE gathering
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

      // 6. Exchange SDP with backend
      const stepSummary = typeof window.getInsuranceContextSummary === "function" ? window.getInsuranceContextSummary() : "";
      const speechEagerness = document.querySelector('input[name="speechEagerness"]:checked')?.value || "low";
      const res = await fetch("/api/live/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sdp: pc.localDescription.sdp,
          voice: voiceSelect.value,
          speechEagerness,
          stepSummary,
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || errData.error || `HTTP ${res.status}`);
      }

      const data = await res.json();
      await pc.setRemoteDescription({ type: "answer", sdp: data.sdp });

      const eagerLabel = { low: "低", medium: "中", high: "高" }[data.speechEagerness || speechEagerness] || speechEagerness;
      appendSystemLog(
        data.speechEagernessApiApplied
          ? `返答テンポ: ${eagerLabel}（speech_eagerness=${data.speechEagerness} 適用）`
          : `返答テンポ: ${eagerLabel}（プロンプト制御で適用）`
      );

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
      console.error("Failed to start session:", err);
      showError(`接続に失敗しました: ${err.message || err}`);
      cleanupSession();
    } finally {
      startScreenVoiceBtn.disabled = false;
      startVoiceOnlyBtn.disabled = false;
    }
  }

  function cleanupSession() {
    isSessionActive = false;
    clearTimeout(speakingTimer);
    setDelegationThinking(false);
    if (dataChannel) {
      try {
        if (dataChannel.readyState === "open") {
          dataChannel.send(JSON.stringify({ type: "session.close" }));
        }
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
    setStatus("待機中・いつでも話しかけてください", "idle");
  }

  // UI Event bindings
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
    cleanupSession();
    transcriptList.innerHTML = "";
  });

  toggleMuteBtn.addEventListener("click", () => {
    if (!micStream) return;
    isMuted = !isMuted;
    micStream.getAudioTracks().forEach((t) => {
      t.enabled = !isMuted;
    });
    sendEvent({ type: isMuted ? "session.input_audio.mute" : "session.input_audio.unmute" });
    toggleMuteBtn.textContent = isMuted ? "🔇 ミュート中" : "🎙️ ミュート";
    toggleMuteBtn.classList.toggle("muted", isMuted);
  });

  toggleScreenBtn.addEventListener("click", async () => {
    if (!isSessionActive) return;
    if (screenStream) {
      await stopScreenShareOnly();
      return;
    }
    try {
      const stream = await requestScreenStream();
      const track = stream.getVideoTracks()[0];
      if (track && videoTransceiver?.sender) {
        await videoTransceiver.sender.replaceTrack(track);
        attachScreenStreamUI(stream);
        setStatus("画面共有中・お話しできます", "listening");
        appendSystemLog("画面共有を再開しました。");
      }
    } catch (err) {
      console.warn("Screen share toggle cancelled:", err);
    }
  });

  // Notify GPT-Live quietly when user changes steps or form options
  window.addEventListener("insurance:state-changed", () => {
    sendCurrentContextQuietly();
  });

  window.addEventListener("beforeunload", () => {
    cleanupSession();
  });
})();
