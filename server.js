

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

wss.on("connection", ws => {

  console.log("Novo usuário conectado.");

  ws.on("message", mensagem => {
    try {
      const dados = JSON.parse(mensagem.toString());

      if (dados.tipo !== "publicar_status") return;

      // ID único obrigatório
      if (
        typeof dados.userId !== "string" ||
        !/^[a-f0-9-]{36}$/i.test(dados.userId)
      ) return;

      if (
        typeof dados.nome !== "string" ||
        typeof dados.media !== "string"
      ) return;

      if (!["image", "video"].includes(dados.mediaType)) return;

      const prefixo = dados.mediaType === "image"
        ? /^data:image\/[a-zA-Z0-9.+-]+;base64,/
        : /^data:video\/[a-zA-Z0-9.+-]+;base64,/;

      if (!prefixo.test(dados.media)) return;

      if (dados.media.length > 10 * 1024 * 1024) return;

      transmitirTodos({
        tipo: "novo_status",
        id: Date.now() + "-" + Math.random().toString(36).slice(2),
        userId: dados.userId,
        nome: dados.nome.slice(0, 40),
        foto: typeof dados.foto === "string"
          ? dados.foto.slice(0, 500000)
          : "",
        media: dados.media,
        mediaType: dados.mediaType,
        data: Date.now()
      });

      console.log("Story recebido de:", dados.userId);

    } catch (erro) {
      console.error("Erro:", erro.message);
    }
  });

  ws.on("close", () => {
    console.log("Usuário desconectado.");
  });

  ws.on("error", erro => {
    console.error(erro.message);
  });
});

server.listen(PORT, () => {
  console.log("T7 Stories ativo na porta", PORT);
});
