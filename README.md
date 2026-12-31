# ⛓️ Chain Trust

**Blockchain-Powered Product Authentication & Anti-Counterfeiting Platform**

Chain Trust is a full-stack web application that leverages the Ethereum blockchain to provide an immutable, transparent supply chain verification system. Manufacturers register products on-chain, and consumers can instantly verify authenticity by scanning the QR code on a pack.

---

## ✨ Key Features

- **Instant Verification**: Dual-mode QR scanner (Camera/Upload) with **client-side cryptographic pre-validation** (SHA-256). Verification is blockchain-first and works even if the database is offline. If the blockchain cannot be reached, the page says so and gives no verdict.
- **My Medicines**: Comprehensive medication dashboard with **frequency-aware adherence streaks**, dose history logging, and real-time scan count tracking to detect unit-level suspicious activity.
- **Intelligent AI Agent**: Role-aware LangChain assistant with **situational awareness** (via `get_view_data`). It can explain UI features, search prescriptions, and manage your cabinet through natural language.
- **Precision Reminders**: High-accuracy notification system using a **look-ahead dispatch strategy** to eliminate cron-drift. Supports granular per-channel (In-App/Email) preferences and lead-time alerts.
- **Prescription Management**: Digital vault for medical documents with **automated OCR extraction** via Tesseract. The AI agent can search the extracted text, and documents can be linked to medicines.
- **Batch Enrollment**: Multi-step manufacturer wizard for registering production runs with **cryptographic salt derivation**. The server marks a batch as completed only after it has found it on the blockchain itself. Includes print-ready PDF label generation.
- **Risk Analytics**: Executive dashboard with **scan locations** from an offline GeoIP database, threat intelligence for suspicious scan clusters, and batch performance metrics.
- **Accounts and Sessions**: Email and Google sign-in, sessions per device that can be **revoked remotely**, and separate portals for customers and manufacturers.

---

## 🏗️ Architecture

```text
ChainTrust/
├── frontend/         → Next.js 16 (React 19, TailwindCSS, Web3.js)
├── backend/          → Express 5 (TypeScript, MongoDB, Nodemailer)
├── ai-service/       → FastAPI (Python, LangChain, OpenRouter)
└── backend/contracts → Solidity Smart Contract (ChainTrust.sol)
```

| Layer          | Tech                          | Purpose                              |
| :------------- | :---------------------------- | :----------------------------------- |
| **Frontend**   | Next.js, TailwindCSS, Web3.js | User interface, wallet interaction   |
| **Backend**    | Express, TypeScript, Mongoose | REST API, auth, product CRUD         |
| **AI Service** | FastAPI, LangChain            | AI-powered medical assistant chatbot |
| **Blockchain** | Solidity, Web3.js             | Immutable product registration       |
| **Database**   | MongoDB                       | User accounts, product metadata      |
| **Storage**    | MinIO (S3-compatible)         | Product images and assets            |

---

## ✅ Prerequisites

Make sure you have the following installed:

- [Node.js](https://nodejs.org/)
- [pnpm](https://pnpm.io/) (Package Manager)
- [Python](https://www.python.org/) (v3.11+) & [uv](https://docs.astral.sh/uv/) (for AI service)
- [MongoDB](https://www.mongodb.com/) (running locally or Atlas)
- [Ganache](https://trufflesuite.com/ganache/) (local blockchain for development)
- [MinIO](https://dl.min.io/community/server/minio/release/)
- [MetaMask](https://metamask.io/) (browser extension — required for UI transactions)

---

## ⚡ Quick Setup (Windows Only)

> [!IMPORTANT]
> This automated setup script is currently optimized for **Windows OS only**. For other operating systems, please follow the [Manual Setup](#🚀-manual-setup-all-os) instructions.

If you are on Windows, you can use the interactive **Setup Assistant** to automate environment configuration, dependency installation, and smart contract deployment in one go.

```powershell
python setup.py
```

The script handles:
- **Environment Configuration**: Automatically populates all `.env` files.
- **Dependency Installation**: Runs `pnpm install` and `uv sync` for you.
- **Smart Contract Deployment**: Deploys to Ganache and updates contract addresses.
- **MetaMask Tutorial**: A guided walkthrough for role-based account setup.

---

## 🚀 Manual Setup (All OS)

### 1. Clone the Repository

```bash
git clone [https://github.com/smv-manovihar/chain-trust.git](https://github.com/smv-manovihar/chain-trust.git)
cd chain-trust
```

### 2. Setup Environment Variables

Copy the example files. Most values for the blockchain will be **automatically populated** by the deployment script later.

```bash
# Backend
cp backend/.env.example backend/.env

# Frontend
cp frontend/.env.example frontend/.env

# AI service
cp ai-service/.env.example ai-service/.env
```

> [!NOTE] 
> You need to add the `PRIVATE_KEY` (Step 3), `JWT_SECRET`, `INTERNAL_API_KEY`, the S3 keys, `GEMINI_API_KEY` or `OPENROUTER_API_KEY` for the AI service, and any external keys (Google, Email, etc.). `JWT_SECRET` and `INTERNAL_API_KEY` must be long random values and the same in `backend/.env` and `ai-service/.env`. Both services stop at startup and name the key if a required one is missing. The `CONTRACT_ADDRESS` and `RPC_URL` are handled by `deploy.js`.

### 3. Start Ganache (Local Blockchain)

Ganache provides a personal Ethereum blockchain for development. This project is optimized for the **Ganache UI (Desktop Application)**.

1. **Create a Workspace (Highly Recommended):** 
   - Open Ganache and select **"New Workspace (Ethereum)"**.
   - **Workspace Name:** `ChainTrust`
   - **Project Integration:** Add the `backend/truffle-config.js` (if exists) or just proceed.
   - **Server Tab:** Set **Port Number** to `7545` and **Network ID** to `1337`.
   - Click **Save Workspace**. Using a workspace ensures your contracts and accounts persist between restarts.
   - _Note: If you use **Quickstart**, ensure the port is `7545` and avoid restarting Ganache frequently as it resets the state._

2. **Retrieve Deployer Key:** In the Accounts tab, click the Key Icon next to the **first account (Index 0)**. Copy this Private Key and paste it into `backend/.env` under `PRIVATE_KEY`.

### 4. Deploy the Smart Contract (Initial Setup)

Before starting the main app, you **must** deploy the smart contract. This compiles `ChainTrust.sol`, deploys it to Ganache, and **automatically configures your `.env` files** with the new address.

```bash
cd backend
pnpm install
node scripts/deploy.js
```

### 5. MetaMask Configuration (Crucial for Local Dev)

To interact with the local blockchain through the frontend, MetaMask must be configured correctly.

1. **Add the Local Network:**
   - Open MetaMask -> Go to settings -> Click the Networks -> **Add Custom Network**.
   - **Network Name:** Ganache Local
   - **New RPC URL:** `http://127.0.0.1:7545`
   - **Chain ID:** `1337`
   - **Currency Symbol:** ETH
   - Click **Save** and switch to this network.

2. **Import the Ganache Account (Deployer/Manufacturer):**
   - Click the **Account Circle Icon** (top right) -> **Import Account**.
   - Paste the **Private Key** you copied from Ganache (Step 3.3).
   - Click **Import**. You now have the funds needed to register products.

3. **The "Nonce" Reset (Fixing Stuck Transactions):**
   - If transactions fail silently or get stuck pending after a Ganache restart, go to MetaMask **Settings -> Advanced -> Clear activity tab data** to reset the internal counter.

### 6. Start the Services

Now that the contract is deployed and configured, you can start the backend and frontend.

```bash
# Terminal 1: MongoDB & MinIO
mongod
./minio.exe server ./data --console-address :9090

# Terminal 2: Backend
cd backend
pnpm dev

# Terminal 3: Frontend
cd frontend
pnpm dev
```

The frontend will be running at **http://localhost:3000**.

### 7. Start the AI Service (Optional)

```bash
cd ai-service
uv sync
uv run main.py
```

---

## 🐳 Docker Deployment

Copy `.env.example` to `.env` in the project root and fill in the required keys first. Compose stops with a message if one is missing.

```bash
# Local: all services, plus MongoDB, MinIO and Ganache
docker-compose -f docker-compose.dev.yml up -d

# Production: app services only, with your own MongoDB and S3 storage
docker-compose up -d
```

Nginx serves the application at `http://localhost`.

---

## 🔐 Sign-in and Verification

- **Email verification is required** before an account can add or change anything. Reading works without it. Codes and links are sent by email. If sending fails outside production, the backend prints them to its log.
- **Google sign-in** links to an existing account with the same address. If that address was never verified, the old password and sessions are removed.
- **Sessions:** after an update that changes the token format, everyone has to sign in once more.

What `/verify` can answer:

| Result | Meaning |
| :--- | :--- |
| Authentic | The batch is on the blockchain, the unit number is in range and nothing speaks against it |
| Warning | The scan history looks like a copied code |
| Safety Recall / Expired | Do not use |
| Not Found, Invalid, Tampered | The blockchain does not know the batch, or the code is wrong |
| Could Not Reach the Blockchain | No verdict. Check the connection and try again |

If only the server's record is missing or unavailable, the blockchain record is shown with a notice.

> [!IMPORTANT]
> The unit codes catch damaged or edited labels, not a determined copier: whoever scans one pack can derive the codes of the whole batch. Copied codes are only noticed through the scan history.

---

## 🧪 Tests

```bash
cd backend && pnpm test       # needs an installed mongod; uses a temporary folder and a free port
cd frontend && pnpm test      # needs backend/node_modules
cd ai-service && uv run pytest
```

The tests use fakes for the blockchain node, storage, email and Google, and never open the configured database. Set `MONGOD_BIN` if `mongod` is not found.

---

## 🔑 Environment Variables

### Backend (`backend/.env`)

| Variable               | Description                              |
| :--------------------- | :--------------------------------------- |
| `PORT`                 | Server port (default: `5000`)            |
| `MONGODB_ADMIN_URI`    | **Required.** MongoDB connection string  |
| `JWT_SECRET`           | **Required.** Secret key for JWT tokens, same as in the AI service |
| `INTERNAL_API_KEY`     | **Required.** Secret for calls between backend and AI service, same in both |
| `TRUST_PROXY`          | Number of reverse proxies in front of the API (default `0`; `1` behind nginx). Rate limits and scan locations are wrong if it does not match |
| `FRONTEND_URL`         | Frontend URL for CORS                    |
| `EMAIL_HOST`           | SMTP host (e.g. Brevo)                   |
| `EMAIL_USER`           | SMTP username                            |
| `EMAIL_PASS`           | SMTP password                            |
| `EMAIL_FROM`           | Sender email address                     |
| `GOOGLE_CLIENT_ID`     | Google OAuth client ID                   |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret               |
| `CONTRACT_ADDRESS`     | Deployed smart contract address, same as in the frontend |
| `RPC_URL`              | Blockchain RPC endpoint for the same chain. New batches stay pending without it |
| `PRIVATE_KEY`          | Wallet private key (for deployment only) |
| `S3_ENDPOINT`          | S3/MinIO endpoint                        |
| `S3_ACCESS_KEY`        | **Required.** S3 access key              |
| `S3_SECRET_KEY`        | **Required.** S3 secret key              |

### AI Service (`ai-service/.env`)

| Variable             | Description                                              |
| :------------------- | :------------------------------------------------------- |
| `MONGO_URI`          | MongoDB connection string (default: `mongodb://localhost:27017`) |
| `JWT_SECRET`         | **Required.** Same value as in the backend               |
| `INTERNAL_API_KEY`   | **Required.** Same value as in the backend               |
| `GEMINI_API_KEY`     | Google AI Studio key. At least one of the two AI keys is **required**; Google is tried first |
| `OPENROUTER_API_KEY` | OpenRouter key. Takes over when Google is not set, fails or reaches its limit |
| `GEMINI_MODEL`       | Google model (default: `gemini-flash-lite-latest`)               |
| `OPENROUTER_MODEL`   | OpenRouter model (default: `openrouter/free`)            |
| `S3_ENDPOINT`        | S3/MinIO endpoint                                        |
| `S3_ACCESS_KEY`      | **Required.** S3 access key                              |
| `S3_SECRET_KEY`      | **Required.** S3 secret key                              |
| `BACKEND_URL`        | Backend URL (default: `http://localhost:5000`)           |

### Frontend (`frontend/.env`)

| Variable                       | Description             |
| :----------------------------- | :---------------------- |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Google OAuth client ID  |
| `NEXT_PUBLIC_CONTRACT_ADDRESS` | Smart contract address  |
| `NEXT_PUBLIC_RPC_URL`          | Blockchain RPC endpoint |
| `NEXT_PUBLIC_API_URL`          | Backend API base URL    |

---

## 📄 License

This project is for educational and development purposes.

