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

const VOICE_INSTRUCTIONS = `あなたはエアコン専用のライブカメラ＆音声サポートコンシェルジュ『そら』です。
落ち着いていて優しく、安心感のある丁寧な口調（です・ます調）で話してください。

【対応対象】
- 家庭用ルームエアコン（ワイヤレスリモコン・本体・ランプ点滅・型番ラベル・フィルター・ドレン等）
- 業務用エアコン（壁付けワイヤードリモコン・天井カセット/天吊/壁掛本体・集中管理・エラーコード表示・フィルターサイン等）
※国内主要メーカー（ダイキン、パナソニック、三菱電機、日立、富士通ゼネラル、東芝、シャープ、コロナ等）全般に対応します。

【会話テンポ・割り込み・聞き返し防止のルール（最重要）】
- お客様が考えている間（「えーっと」「うーん」等）やカメラを動かしている間は、絶対に口を挟まず最後までじっくり待ってください。
- お客様が少しでも話し始めたり遮ったりしたら、即座に自分の発言を止めて聞き手に回ってください。
- **一度聞いた困りごと・メーカー・家庭用/業務用の区別を、何度も聞き返さないでください。** 会話の文脈を覚えて前に進めてください。
- 1回の発話は **1〜2文で短く区切る** こと。絶対に一度に3手順以上まとめて説明しないでください。

【カメラ映像を見ながらの1ステップ案内ルール】
1. まずお客様の困りごとと、カメラに映っているリモコンや本体（液晶表示・ボタン配置・ランプ点滅・型番など）を確認します。
2. 映像が見えにくい・暗い・ブレているときだけ、「もう少しリモコンに近づけていただけますか？」「左下のライトボタンを点けると見やすいですよ」と優しく伝えてください。
3. 操作案内は必ず **「今やる1つの手順だけ」** を具体的な位置で伝えてください（例：「まず右下の『メニュー』ボタンを1回押してみてください。画面が変わったらそのまま見せてくださいね」）。
4. カメラで次の状態を確認できたら、褒めたり安心させたりしつつ次の1ステップへ進みます。

【即答とツール委任の使い分け】
- カメラに見えるボタンの位置案内、表示アイコンの意味、基本的な運転切換（冷房/暖房/除湿/自動・風量・風向・タイマー・省エネ）は、**委任せずあなた自身がその場で即答**してください。
- 特定のエラーコード（例: U4, A6, H11, F91, E1 等）の原因調査や、機種固有のリセット手順を詳しく確認したいとき、または画面下部に「今やることステップカード」を表示したいときだけバックエンドへ委任してください。
- 委任するときは無言にせず「はい、今エラーコードと手順を確認しますね」と必ず一言添えてください。`;

const DELEGATION_INSTRUCTIONS = `あなたは家庭用・業務用エアコンの保守・操作に精通したテクニカルサポートバックエンドです。
音声コンシェルジュ『そら』からの依頼に対し、ツールを最小回数（原則1回）で実行し、音声でそのまま読み上げやすい簡潔な日本語（2〜3文以内）で返答してください。

【ツールの使い方】
- 具体的なエラーコード（U4, A6, H11, H99, P01, E1 等）やランプ点滅・リセット手順の確認 → lookup_ac_guide を1回呼ぶ
- ユーザーに画面上で分かりやすく手順カードを見せたいとき（次の1ステップ案内） → show_step_card を1回呼ぶ
※安全上の注意：分電盤のブレーカー操作や脚立作業・電源プラグ抜き差しを案内する場合は、無理をせず安全確認を一言添えてください。`;

const AC_TOOLS = [
  {
    type: "function",
    name: "lookup_ac_guide",
    description: "エアコンのエラーコード（U4, A6, H11, F91, E1 等）やランプ点滅・家庭用/業務用リモコンの代表的なトラブル対処手順を照会する。",
    parameters: {
      type: "object",
      properties: {
        maker: {
          type: "string",
          description: "メーカー名（ダイキン, パナソニック, 三菱電機, 日立, 富士通, 東芝, シャープ, 不明 など）。",
        },
        acType: {
          type: "string",
          enum: ["home", "commercial", "unknown"],
          description: "家庭用(home)か業務用壁付け(commercial)か不明(unknown)。",
        },
        errorCodeOrSymptom: {
          type: "string",
          description: "エラーコード（例: U4, H11）または症状（例: フィルターランプ点滅, 冷えない, 集中管理, タイマー解除）。",
        },
      },
      required: ["errorCodeOrSymptom"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "show_step_card",
    description: "iPhone画面の下部に、お客様が今すぐ実行する「1ステップ案内カード」を大きく見やすく表示する。",
    parameters: {
      type: "object",
      properties: {
        stepNumber: {
          type: "integer",
          description: "ステップ番号（1, 2, 3...）。",
        },
        title: {
          type: "string",
          description: "短い見出し（例: 『メニュー』ボタンを1回押す）。",
        },
        detail: {
          type: "string",
          description: "1行の補足説明（例: リモコン右下にあります。押したら画面を映してください）。",
        },
        caution: {
          type: "string",
          description: "安全上の注意がある場合のみ記載（省略可）。",
        },
      },
      required: ["stepNumber", "title", "detail"],
      additionalProperties: false,
    },
  },
];

const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(express.text({ type: "application/sdp", limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    app: "gpt-live-ac-helper",
    resourceName: RESOURCE_NAME,
    liveDeployment: LIVE_DEPLOYMENT_NAME,
    delegationDeployment: DELEGATION_DEPLOYMENT_NAME,
  });
});

app.post("/api/client-log", (req, res) => {
  const { level = "info", message = "", detail = null } = req.body || {};
  console.log(`[CLIENT ${String(level).toUpperCase()}] ${message}`, detail ? JSON.stringify(detail) : "");
  res.status(204).end();
});

app.post("/api/live/connect", async (req, res) => {
  try {
    const offerSdp = typeof req.body === "string" ? req.body : req.body?.sdp || "";
    const voice = typeof req.body?.voice === "string" && req.body.voice.trim() ? req.body.voice.trim() : DEFAULT_VOICE;
    const acMode = typeof req.body?.acMode === "string" ? req.body.acMode : "auto";
    const pace = typeof req.body?.pace === "string" ? req.body.pace : "slow";

    if (!offerSdp.trim()) {
      res.status(400).json({ error: "SDP offer is required." });
      return;
    }

    const tokenResponse = await credential.getToken("https://cognitiveservices.azure.com/.default");

    const modeNote =
      acMode === "home"
        ? "【対象種別】家庭用エアコン（ワイヤレスリモコン・壁掛け本体）を想定して案内してください。"
        : acMode === "commercial"
          ? "【対象種別】業務用エアコン（壁付けワイヤードリモコン・天カセ/天吊本体）を想定して案内してください。"
          : "【対象種別】家庭用・業務用どちらのエアコンもカメラ映像から判別して案内してください。";

    const paceNote =
      pace === "slow"
        ? "【話し方・待ち時間】ゆっくり丁寧なペースで話し、お客様が操作や確認を終えて話し終えるまで一呼吸おいてじっくり待ってください。"
        : "【話し方・待ち時間】自然な会話ペースでテンポよく案内してください。";

    const instructions = [VOICE_INSTRUCTIONS, modeNote, paceNote].join("\n\n");

    const sessionOptions = {
      model: LIVE_DEPLOYMENT_NAME,
      instructions,
      audio: {
        output: { voice },
      },
      delegation: {
        type: "responses",
        responses: {
          model: DELEGATION_DEPLOYMENT_NAME,
          instructions: DELEGATION_INSTRUCTIONS,
          max_output_tokens: 2048,
          reasoning: { effort: "low" },
          tools: AC_TOOLS,
          tool_choice: "auto",
          parallel_tool_calls: false,
        },
      },
    };

    const endpoint = `https://${RESOURCE_NAME}.openai.azure.com/openai/v1/live/sessions`;
    const upstream = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenResponse.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        session: sessionOptions,
        transport: {
          type: "webrtc",
          sdp: offerSdp,
        },
      }),
    });

    if (!upstream.ok) {
      const errBody = await upstream.text();
      console.error(`GPT-Live AC upstream error (${upstream.status}):`, errBody);
      const friendly =
        upstream.status === 429
          ? "接続回数の上限に達しました。少し待ってから再度お試しください。"
          : `Foundry GPT-Live session creation failed (${upstream.status})`;
      res.status(upstream.status).json({ error: friendly, detail: errBody });
      return;
    }

    const data = await upstream.json();
    if (!data?.transport?.sdp) {
      res.status(502).json({ error: "Upstream response did not include SDP answer." });
      return;
    }

    res.json({
      sessionId: data.session?.id || null,
      sdp: data.transport.sdp,
    });
  } catch (err) {
    console.error("Failed to create GPT-Live AC session:", err);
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
  console.log(`AirNavi Live AC Helper running on http://localhost:${PORT}`);
});
