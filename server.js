
const http = require("http");
const WebSocket = require("ws");

const PORT = process.env.PORT || 10000;

const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("T7 Stories Server Online");
});

const wss = new WebSocket.Server({
  server,
  path: "/ws",
  maxPayload: 12 * 1024 * 1024
});

function transmitirTodos(dados) {
  const mensagem = JSON.stringify(dados);

  wss.clients.forEach(cliente => {
    if (cliente.readyState === WebSocket.OPEN) {
      cliente.send(mensagem);
    }
  });
}

wss.on("connection", (ws) => {
  console.log("Usuário conectado. Total:", wss.clients.size);

  ws.on("message", (mensagem) => {
    try {
      const dados = JSON.parse(mensagem.toString());

      if (dados.tipo === "publicar_status") {
        if (
          typeof dados.nome !== "string" ||
          typeof dados.media !== "string" ||
          !["image", "video"].includes(dados.mediaType)
        ) return;

        if (
          !dados.media.startsWith("data:image/") &&
          !dados.media.startsWith("data:video/")
        ) return;

        if (dados.media.length > 10 * 1024 * 1024) return;

        transmitirTodos({
          tipo: "novo_status",
          id: Date.now() + "-" + Math.random().toString(36).slice(2),
          nome: dados.nome.slice(0, 40),
          foto: typeof dados.foto === "string" ? dados.foto : "",
          media: dados.media,
          mediaType: dados.mediaType,
          data: Date.now()
        });
      }

    } catch (erro) {
      console.error("Erro ao processar mensagem:", erro.message);
    }
  });

  ws.on("close", () => {
    console.log("Usuário desconectado.");
  });

  ws.on("error", erro => {
    console.error("WebSocket:", erro.message);
  });
});

server.listen(PORT, () => {
  console.log("T7 Stories ativo na porta", PORT);
});
