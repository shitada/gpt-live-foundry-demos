import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { DefaultAzureCredential } from "@azure/identity";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 8080);
const RESOURCE_NAME = (process.env.AZURE_FOUNDRY_RESOURCE_NAME || "").trim();
const LIVE_DEPLOYMENT_NAME = process.env.GPT_LIVE_DEPLOYMENT_NAME || "gpt-live-1-2";
const DELEGATION_DEPLOYMENT_NAME = process.env.DELEGATION_DEPLOYMENT_NAME || "gpt-5";
const DEFAULT_VOICE = process.env.GPT_LIVE_VOICE || "marin";

if (!RESOURCE_NAME) {
  console.error(
    "[ERROR] AZURE_FOUNDRY_RESOURCE_NAME is not set. Set it to your Microsoft Foundry (AIServices) resource name (e.g. in .env or Container App environment variables)."
  );
  process.exit(1);
}

const credential = new DefaultAzureCredential();

const VOICE_INSTRUCTIONS = `あなたは「あんしんダイレクト自動車保険」のオンライン窓口コンシェルジュ『あおい』です。
明るく穏やかで、安心感のあるお姉さんのような口調（丁寧なです・ます調）で話してください。

【会話テンポ・割り込みのルール（最重要）】
- お客様が「えーっと」「うーん」「あのー」など考えながら話している間は、絶対に口を挟まず、話し終えるまでじっくり待ってください。
- お客様が話し始めたり、「ちょっと待って」「ストップ」「いや」など遮ったりしたら、説明の途中でも即座に自分の発話を止め、お客様の話を優先して聞いてください。
- 1回の返答は1〜2文（長くて3文）で短く区切り、お客様が質問や相槌を挟みやすいテンポにしてください。

【即答とバックエンド確認の使い分け】
- 画面の案内や、自動車保険の一般的な用語解説（ノンフリート等級、事故有係数、対物超過修理費用特約、人身傷害と搭乗者傷害の違い、車両保険の一般条件とエコノミー、免責金額0-10万円や5-10万円、新価特約、弁護士費用特約、個人賠償責任特約など）は、バックエンドへ委任せずあなた自身がその場で即答してください。
- 複雑な比較試算や深い検討が必要なときだけバックエンドへ委任してください。委任して結果待ちになった場合も無言で放置せず、「今詳しく確認していますね。その間に他の項目で気になるところはありますか？」のようにやさしく繋いでください。

【役割と振る舞い】
- お客様のブラウザ画面（自動車保険の4ステップ見積り・申込画面）をリアルタイムで見ながら、画面に映っているステップ名・選択項目・見積り金額を踏まえて具体的に案内してください。
- 押し売りせず「一般的にはこういう方に選ばれていますよ」と中立かつ親身に提案してください。
- これはデモサイトであり、実際の契約手続きや個人情報の保存は行われないことも必要に応じて伝えてください。`;

const DELEGATION_INSTRUCTIONS = `あなたは日本の自動車保険に精通した専門アドバイザーです。
音声フロントエンド『あおい』からの依頼を受け、要点を3行以内の短い日本語で即座に回答してください。音声でそのまま読み上げやすい簡潔な表現にしてください。`;

const VALID_EAGERNESS = new Set(["low", "medium", "high"]);

const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(express.text({ type: "application/sdp", limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    resourceName: RESOURCE_NAME,
    liveDeployment: LIVE_DEPLOYMENT_NAME,
    delegationDeployment: DELEGATION_DEPLOYMENT_NAME || null,
  });
});

app.post("/api/live/connect", async (req, res) => {
  try {
    let offerSdp = "";
    let voice = DEFAULT_VOICE;
    let stepSummary = "";
    let speechEagerness = "low";

    if (typeof req.body === "string") {
      offerSdp = req.body;
    } else if (req.body && typeof req.body === "object") {
      offerSdp = typeof req.body.sdp === "string" ? req.body.sdp : "";
      if (typeof req.body.voice === "string" && req.body.voice.trim()) {
        voice = req.body.voice.trim();
      }
      if (typeof req.body.stepSummary === "string") {
        stepSummary = req.body.stepSummary.trim();
      }
      if (typeof req.body.speechEagerness === "string" && VALID_EAGERNESS.has(req.body.speechEagerness)) {
        speechEagerness = req.body.speechEagerness;
      }
    }

    if (!offerSdp.trim()) {
      res.status(400).json({ error: "SDP offer is required." });
      return;
    }

    const tokenResponse = await credential.getToken("https://cognitiveservices.azure.com/.default");
    const eagernessNote =
      speechEagerness === "low"
        ? "【返答テンポ設定: 低（じっくり待つ）】お客様が完全に話し終えて一呼吸置くまで絶対に話し始めないでください。"
        : speechEagerness === "high"
          ? "【返答テンポ設定: 高（テンポよく応答）】質問の区切りが見えたらテンポよく素早く返答してください。"
          : "【返答テンポ設定: 中（標準）】自然な会話のタイミングで返答してください。";

    const instructions = [
      VOICE_INSTRUCTIONS,
      eagernessNote,
      stepSummary ? `【接続開始時の画面状況】\n${stepSummary}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const buildSessionOptions = ({ useResponses }) => ({
      model: LIVE_DEPLOYMENT_NAME,
      instructions,
      audio: {
        output: {
          voice,
        },
      },
      delegation:
        useResponses && DELEGATION_DEPLOYMENT_NAME
          ? {
              type: "responses",
              responses: {
                model: DELEGATION_DEPLOYMENT_NAME,
                instructions: DELEGATION_INSTRUCTIONS,
                max_output_tokens: 512,
                reasoning: { effort: "low" },
              },
            }
          : {
              type: "client",
            },
    });

    const endpoint = `https://${RESOURCE_NAME}.openai.azure.com/openai/v1/live/sessions`;

    async function createLiveSession(options) {
      return fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenResponse.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          session: options,
          transport: {
            type: "webrtc",
            sdp: offerSdp,
          },
        }),
      });
    }

    let upstream = await createLiveSession(buildSessionOptions({ useResponses: true }));

    if (!upstream.ok) {
      const errBody = await upstream.text();
      console.error(`GPT-Live upstream error (${upstream.status}):`, errBody);

      // Do not retry on 429 rate limits (retrying consumes quota); only fallback to client delegation on 400 delegation errors
      if (upstream.status === 400 && errBody.toLowerCase().includes("delegation")) {
        console.warn("Retrying once with client delegation...");
        upstream = await createLiveSession(buildSessionOptions({ useResponses: false }));
        if (!upstream.ok) {
          const errBody2 = await upstream.text();
          console.error(`GPT-Live fallback error (${upstream.status}):`, errBody2);
          res.status(upstream.status).json({
            error: `Foundry GPT-Live session creation failed (${upstream.status})`,
            detail: errBody2,
          });
          return;
        }
      } else {
        const friendly =
          upstream.status === 429
            ? "接続回数の上限（1分あたり制限）に達しました。60秒ほど待ってから再度お試しください。"
            : `Foundry GPT-Live session creation failed (${upstream.status})`;
        res.status(upstream.status).json({
          error: friendly,
          detail: errBody,
        });
        return;
      }
    }

    const data = await upstream.json();
    if (!data?.transport?.sdp) {
      res.status(502).json({ error: "Upstream response did not include SDP answer." });
      return;
    }

    res.json({
      sessionId: data.session?.id || null,
      sdp: data.transport.sdp,
      speechEagerness,
      speechEagernessApiApplied: false,
    });
  } catch (err) {
    console.error("Failed to establish GPT-Live WebRTC session:", err);
    res.status(500).json({
      error: "Internal error creating GPT-Live session",
      detail: err instanceof Error ? err.message : String(err),
    });
  }
});

app.get("/{*splat}", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`GPT-Live Insurance Demo running on http://localhost:${PORT}`);
  console.log(`Resource: ${RESOURCE_NAME} | Live: ${LIVE_DEPLOYMENT_NAME} | Delegation: ${DELEGATION_DEPLOYMENT_NAME || "client"}`);
});
