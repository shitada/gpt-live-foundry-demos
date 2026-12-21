# Microsoft Foundry GPT-Live-1.2 デモアプリ集

Microsoft Foundry のリアルタイム音声・映像マルチモーダルモデル **`gpt-live-1.2`** と、バックエンド委任モデル **`gpt-5`**（Responses API Delegation）を組み合わせた 3 つの WebRTC デモアプリと、ワンコマンドで再現できる Azure Bicep IaC・デプロイスクリプトをまとめたリポジトリです。

ブラウザから **音声＋画面共有** または **音声＋スマホカメラ映像** を WebRTC でリアルタイム送信し、AI コンシェルジュと自然な割り込み（バージイン）会話・グラフ自動操作・1ステップずつの現場サポートを体験できます。

---

## 収録している 3 つのデモアプリ

### 1. 自動車保険コンシェルジュ「あおい」（`apps/insurance-concierge`）
- **体験内容**: 4 ステップの自動車保険オンライン見積り画面をブラウザで画面共有しながら、専門用語（ノンフリート等級、事故有係数、免責金額 0-10 万円、車両保険の一般条件とエコノミー、各種特約など）を声で相談できます。
- **特徴**:
  - 画面共有（`getDisplayMedia`）＋双方向音声（WebRTC）
  - 返答テンポ（`speech_eagerness`）や声質の切替
  - 一般的な解説は `gpt-live-1.2` が即答し、複雑な比較・検討のみ `gpt-5` へ委任

![自動車保険コンシェルジュ「あおい」の画面](./docs/images/insurance-concierge.png)

- **デモ動画（音声付き MP4）**: [01_insurance_demo.mp4 を再生・ダウンロード（GitHub Releases）](https://github.com/shitada/gpt-live-foundry-demos/releases/download/demo-videos/01_insurance_demo.mp4)

### 2. RetailPulse BI データアナリスト「ハルカ」（`apps/bi-copilot`）
- **体験内容**: Power BI 風の経営ダッシュボードを画面共有しながら、「11月に急落している原因をチャネル別に分解して積み上げ棒グラフにして」「業務メモや欠品ログを調べて」と声で指示すると、AI がツール呼び出しでダッシュボードを自動操作しインサイトを解説します。
- **特徴**:
  - `gpt-live-1.2` + `gpt-5` Delegation による Function Calling（`query_data_breakdown` / `set_dashboard_view` / `get_anomaly_notes` / `reset_dashboard`）
  - 画面上のスライサー・グラフ種別・分解軸・ハイライト月がリアルタイム連動

![RetailPulse BI「ハルカ」の画面](./docs/images/bi-copilot.png)

- **デモ動画（音声付き MP4）**: [02_bi_copilot_demo.mp4 を再生・ダウンロード（GitHub Releases）](https://github.com/shitada/gpt-live-foundry-demos/releases/download/demo-videos/02_bi_copilot_demo.mp4)

### 3. エアナビ・ライブ「そら」（`apps/ac-camera-helper`）
- **体験内容**: スマートフォンの背面カメラで家庭用・業務用エアコンのリモコンや本体のランプ点滅・エラーコードを映しながら、声で 1 ステップずつ操作・トラブル対処の案内を受けられるモバイル向けデモです。
- **特徴**:
  - モバイル縦画面ファースト設計（iPhone Safari 等の背面カメラ＋マイク対応）
  - エラーコード照会（`lookup_ac_guide`）および画面下部の「1 ステップ案内カード」表示（`show_step_card`）
  - 家庭用 / 業務用モード切替、ゆっくり丁寧な会話ペース設定

<p align="center">
  <img src="./docs/images/ac-camera-helper.png" alt="エアナビ・ライブ「そら」のモバイル画面" width="320" />
</p>

- **デモ動画（音声付き MP4）**: [03_ac_helper_demo.mp4 を再生・ダウンロード（GitHub Releases）](https://github.com/shitada/gpt-live-foundry-demos/releases/download/demo-videos/03_ac_helper_demo.mp4)

---

## アーキテクチャ

1 つの最小構成 **Microsoft Foundry（AIServices）** リソースと、1 つの **Azure Container Apps Environment**（＋ ACR ＋ Log Analytics）の上に 3 つの Container Apps を配置します。API キーは一切使わず、各 Container App の **System-Assigned Managed Identity** に RBAC ロールを付与して認証します。

```mermaid
flowchart LR
  User["ブラウザ / スマホ<br/>(WebRTC 音声 + 画面共有/カメラ)"]

  subgraph RG["Azure Resource Group"]
    subgraph CAE["Azure Container Apps Environment + Log Analytics"]
      App1["Container App 1<br/>gpt-live-insurance-demo<br/>(System-Assigned MI)"]
      App2["Container App 2<br/>gpt-live-bi-copilot<br/>(System-Assigned MI)"]
      App3["Container App 3<br/>gpt-live-ac-helper<br/>(System-Assigned MI)"]
    end

    ACR["Azure Container Registry<br/>(Basic / Admin無効)<br/>RBAC: AcrPull"]

    subgraph Foundry["Microsoft Foundry (AIServices S0)"]
      Live["Deployment: gpt-live-1-2<br/>(gpt-live-1.2 / GlobalStandard)"]
      Gpt5["Deployment: gpt-5<br/>(gpt-5 / GlobalStandard)"]
    end
  end

  User -- "HTTPS /api/live/connect<br/>(SDP Offer/Answer 交換)" --> App1
  User -- "HTTPS /api/live/connect" --> App2
  User -- "HTTPS /api/live/connect" --> App3

  User -. "WebRTC メディア直接通信<br/>(Audio / Video / DataChannel)" .-> Live

  App1 -- "Entra ID Token<br/>(Cognitive Services OpenAI User /<br/>Cognitive Services User)" --> Live
  App2 -- "Entra ID Token" --> Live
  App3 -- "Entra ID Token" --> Live

  Live -- "Responses Delegation" --> Gpt5

  App1 -. "AcrPull" .-> ACR
  App2 -. "AcrPull" .-> ACR
  App3 -. "AcrPull" .-> ACR
```

---

## リポジトリ構成

```text
.
├── README.md
├── LICENSE
├── .gitignore
├── docs/
│   └── images/                      # 3アプリの画面キャプチャ
├── infra/
│   ├── main.bicep                   # 全体オーケストレーション (RGスコープ)
│   ├── main.bicepparam              # デフォルトパラメータ (eastus2)
│   └── modules/
│       ├── foundry.bicep            # Microsoft Foundry (AIServices) + モデルデプロイ
│       └── container-app.bicep      # Container App + Managed Identity RBAC
├── scripts/
│   ├── deploy.ps1                   # PowerShell 一気通貫デプロイスクリプト
│   └── deploy.sh                    # Bash 一気通貫デプロイスクリプト
└── apps/
    ├── insurance-concierge/         # 自動車保険コンシェルジュ（あおい）
    ├── bi-copilot/                  # RetailPulse BI（ハルカ）
    └── ac-camera-helper/            # エアナビ・ライブ（そら）
```

---

## 前提条件

- **Azure サブスクリプション**（リソースグループ作成および RBAC ロール割り当て権限：`Owner` または `Contributor` + `User Access Administrator`）
- **`gpt-live-1.2`** および **`gpt-5`**（`GlobalStandard`）が利用可能なリージョン（デフォルトは `eastus2`）でのクォータ
- **Azure CLI**（`az` 2.60 以上推奨、Bicep CLI 同梱）
- （Bash スクリプトまたはローカル実行を使う場合）**Node.js 22 以上**

---

## クイックデプロイ（推奨）

リポジトリをクローンして Azure にログインし、デプロイスクリプトを実行するだけで **Bicep によるインフラ構築 → ACR での 3 イメージビルド → Container Apps 更新** まで完了します。ローカルに Docker は不要です（`az acr build` を使用します）。

### PowerShell（Windows / macOS / Linux）

```powershell
git clone https://github.com/shitada/gpt-live-foundry-demos.git
cd gpt-live-foundry-demos

az login
# 必要に応じてサブスクリプションを指定
# az account set --subscription "<your-subscription-id>"

./scripts/deploy.ps1 -ResourceGroup rg-gpt-live-demos -Location eastus2 -NamePrefix gptlive
```

### Bash（macOS / Linux / WSL / Azure Cloud Shell）

```bash
git clone https://github.com/shitada/gpt-live-foundry-demos.git
cd gpt-live-foundry-demos

az login
# 必要に応じてサブスクリプションを指定
# az account set --subscription "<your-subscription-id>"

chmod +x ./scripts/deploy.sh
./scripts/deploy.sh rg-gpt-live-demos eastus2 gptlive
```

完了すると、3 つの Container Apps の HTTPS URL がコンソールに出力されます。そのままブラウザやスマートフォンから開いてお試しください。

---

## 手動デプロイ手順（ステップ別）

スクリプトを使わず手動で実行する場合は以下の手順です。

### 1. リソースグループ作成 & Bicep デプロイ

```bash
RG="rg-gpt-live-demos"
LOCATION="eastus2"

az group create --name "$RG" --location "$LOCATION"

az deployment group create \
  --resource-group "$RG" \
  --template-file ./infra/main.bicep \
  --parameters ./infra/main.bicepparam \
  --parameters location="$LOCATION" namePrefix="gptlive"
```

デプロイ出力から `acrName` と `acrLoginServer` を確認します。

### 2. ACR で 3 アプリのコンテナイメージをビルド

```bash
ACR_NAME="<出力された acrName>"
ACR_LOGIN_SERVER="${ACR_NAME}.azurecr.io"
TAG="v1"

az acr build --registry "$ACR_NAME" --image "insurance-concierge:${TAG}" ./apps/insurance-concierge
az acr build --registry "$ACR_NAME" --image "bi-copilot:${TAG}" ./apps/bi-copilot
az acr build --registry "$ACR_NAME" --image "ac-camera-helper:${TAG}" ./apps/ac-camera-helper
```

### 3. Container Apps に ACR Managed Identity を設定して更新

```bash
for pair in \
  "gpt-live-insurance-demo:insurance-concierge" \
  "gpt-live-bi-copilot:bi-copilot" \
  "gpt-live-ac-helper:ac-camera-helper"; do
  APP="${pair%%:*}"
  IMG="${pair##*:}"

  az containerapp registry set \
    --name "$APP" \
    --resource-group "$RG" \
    --server "$ACR_LOGIN_SERVER" \
    --identity system

  az containerapp update \
    --name "$APP" \
    --resource-group "$RG" \
    --image "${ACR_LOGIN_SERVER}/${IMG}:${TAG}"
done
```

---

## ローカルでの動作確認

デプロイ済みの Microsoft Foundry リソースに対して、`az login` の認証情報（`DefaultAzureCredential`）でローカル起動することもできます。

```bash
cd apps/insurance-concierge   # または bi-copilot / ac-camera-helper
cp .env.example .env
# .env の AZURE_FOUNDRY_RESOURCE_NAME に作成された Foundry リソース名を設定

npm install
npm start
# http://localhost:8080 で起動
```

> **注意**: `AZURE_FOUNDRY_RESOURCE_NAME` が未設定の場合、サーバーは起動時にエラーメッセージを出して終了します。また、ローカル実行するユーザーアカウントには Foundry リソースに対する **Cognitive Services OpenAI User** および **Cognitive Services User** ロールが必要です（デプロイスクリプト経由の場合は自動付与されます）。

---

## 料金目安

- **Azure Container Apps**: `minReplicas: 0`（アイドル時ゼロスケール）のため、アクセスしていない間のコンピューティング課金はほぼ発生しません。デモ利用時は月間無料枠〜数ドル程度に収まります。
- **Azure Container Registry（Basic）**: 約 $5 / 月（約 $0.17 / 日）。
- **Log Analytics Workspace**: 少量ログであれば無料枠（月 5GB）または数ドル未満。
- **Microsoft Foundry（`gpt-live-1.2` / `gpt-5` GlobalStandard）**: 従量課金（音声・映像・テキストの入出力トークンに応じた課金）。利用しない時間は課金されません。

※ 最新の正確な単価は [Azure 料金計算ツール](https://azure.microsoft.com/pricing/calculator/) をご確認ください。

---

## クリーンアップ（リソース削除）

検証が終わったら、リソースグループごと削除すればすべてのリソースの課金を停止できます。

```bash
az group delete --name rg-gpt-live-demos --yes --no-wait
```

> Microsoft Foundry（Cognitive Services）リソースは削除後 48 時間「ソフト削除」状態になります。同名で即座に再作成したい場合は、`az cognitiveservices account purge` で完全削除してください。

---

## ライセンス

[MIT License](./LICENSE)
