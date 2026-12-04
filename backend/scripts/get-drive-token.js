import "../env.js";
import http from "node:http";
import { google } from "googleapis";

const clientId = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
const redirectUri = process.env.GOOGLE_REDIRECT_URI || "http://localhost:4000/oauth2callback";

if (!clientId || !clientSecret) {
  console.error("Error: GOOGLE_CLIENT_ID dan GOOGLE_CLIENT_SECRET harus diisi di backend/.env terlebih dahulu.");
  process.exit(1);
}

const parsedRedirect = new URL(redirectUri);
const port = Number(parsedRedirect.port || 4000);
const callbackPath = parsedRedirect.pathname || "/oauth2callback";

const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);

const authUrl = oauth2Client.generateAuthUrl({
  access_type: "offline",
  prompt: "consent",
  scope: ["https://www.googleapis.com/auth/drive"],
});

const server = http.createServer(async (req, res) => {
  if (!req.url) {
    res.writeHead(400);
    res.end("Bad request");
    return;
  }

  const reqUrl = new URL(req.url, `http://localhost:${port}`);
  if (reqUrl.pathname !== callbackPath) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }

  const errorParam = reqUrl.searchParams.get("error");
  if (errorParam) {
    res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<h1>Otorisasi gagal</h1><p>${errorParam}</p>`);
    console.error("\nOtorisasi ditolak:", errorParam);
    server.close(() => process.exit(1));
    return;
  }

  const code = reqUrl.searchParams.get("code");
  if (!code) {
    res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<h1>Kode otorisasi tidak ditemukan</h1>");
    return;
  }

  try {
    const { tokens } = await oauth2Client.getToken(code);

    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(
      "<h1>Otorisasi Google Drive berhasil!</h1><p>Silakan kembali ke terminal untuk menyalin GOOGLE_REFRESH_TOKEN ke backend/.env. Tab ini boleh ditutup.</p>",
    );

    console.log("\n=== BERHASIL MENDAPATKAN TOKEN GOOGLE DRIVE ===");
    if (tokens.refresh_token) {
      console.log(`GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}`);
      console.log("\nTempelkan baris di atas ke file backend/.env Anda.");
    } else {
      console.warn(
        "Google tidak mengembalikan refresh_token baru. Pastikan akun belum pernah mengotorisasi tanpa mencabut akses, atau buka https://myaccount.google.com/permissions lalu cabut akses app dan jalankan ulang script ini.",
      );
    }

    server.close(() => process.exit(0));
  } catch (err) {
    res.writeHead(500, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<h1>Gagal menukar token</h1><p>Lihat detail error di terminal.</p>");
    console.error("\nGagal menukar authorization code menjadi token:", err);
    server.close(() => process.exit(1));
  }
});

server.listen(port, () => {
  console.log("\n1. Buka URL berikut di browser untuk login akun Google Drive kantor:");
  console.log(`\n${authUrl}\n`);
  console.log(`2. Setelah login & klik Izinkan, callback akan diterima di ${redirectUri}`);
  console.log("   Menunggu callback...\n");
});
