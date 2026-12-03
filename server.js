
const http = require("http");
const { WebSocketServer } = require("ws");
const { randomUUID } = require("crypto");

const PORT = process.env.PORT || 10000;
const MAX_MEDIA_SIZE = 10 * 1024 * 1024;
const STORY_DURATION = 24 * 60 * 60 * 1000;

const server = http.createServer((req, res) => {
  res.writeHead(200);
  res.end("T7 Stories online");
});

const wss = new WebSocketServer({
  server,
  path: "/ws",
  maxPayload: 12 * 1024 * 1024
});

// Stories mantidos apenas na memória.
const stories = new Map();
const usuarios = new Map();

function enviar(ws, dados) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(dados));
  }
}

function dadosStory(story, paraDono = false) {
  return {
    id: story.id,
    userId: story.userId,
    nome: story.nome,
    foto: story.foto,
    media: story.media,
    mediaType: story.mediaType,
    data: story.data,
    totalVisualizacoes: story.visualizacoes.size,

    // Os nomes e fotos dos espectadores só são enviados ao autor.
    visualizacoes: paraDono
      ? Array.from(story.visualizacoes.values())
      : []
  };
}

function enviarLista(ws) {
  const lista = [];

  for (const story of stories.values()) {
    lista.push(
      dadosStory(story, ws.userId === story.userId)
    );
  }

  enviar(ws, {
    tipo: "lista_status",
    stories: lista
  });
}

function transmitirStory(story) {
  for (const cliente of wss.clients) {
    if (cliente.readyState !== 1 || !cliente.userId) continue;

    enviar(cliente, {
      tipo: "novo_status",
      story: dadosStory(
        story,
        cliente.userId === story.userId
      )
    });
  }
}

function transmitirVisualizacoes(story) {
  for (const cliente of wss.clients) {
    if (cliente.readyState !== 1 || !cliente.userId) continue;

    const ehDono = cliente.userId === story.userId;

    enviar(cliente, {
      tipo: "atualizar_visualizacoes",
      storyId: story.id,
      totalVisualizacoes: story.visualizacoes.size,

      visualizacoes: ehDono
        ? Array.from(story.visualizacoes.values())
        : []
    });
  }
}

// Remove Stories com mais de 24 horas.
setInterval(() => {
  const agora = Date.now();

  for (const [id, story] of stories) {
    if (agora - story.data > STORY_DURATION) {
      stories.delete(id);

      for (const cliente of wss.clients) {
        enviar(cliente, {
          tipo: "story_expirado",
          storyId: id
        });
      }
    }
  }
}, 60 * 1000);

wss.on("connection", ws => {
  ws.userId = null;

  ws.on("message", mensagem => {
    try {
      const dados = JSON.parse(mensagem.toString());

      // Identificação do usuário.
      if (dados.tipo === "conectar_usuario") {
        if (
          typeof dados.userId !== "string" ||
          dados.userId.length > 150
        ) return;

        ws.userId = dados.userId;

        usuarios.set(ws.userId, {
          userId: ws.userId,
          nome: String(dados.nome || "Visitante").slice(0, 60),
          foto: typeof dados.foto === "string"
            ? dados.foto.slice(0, 2 * 1024 * 1024)
            : ""
        });

        enviarLista(ws);
        return;
      }

      if (!ws.userId) return;

      const usuario = usuarios.get(ws.userId);
      if (!usuario) return;

      // Publicação de um Story.
      if (dados.tipo === "publicar_status") {
        if (
          typeof dados.media !== "string" ||
          dados.media.length > MAX_MEDIA_SIZE ||
          (
            !dados.media.startsWith("data:image/") &&
            !dados.media.startsWith("data:video/")
          )
        ) return;

        if (
          dados.mediaType !== "image" &&
          dados.mediaType !== "video"
        ) return;

        const story = {
          id: randomUUID(),
          userId: ws.userId,
          nome: usuario.nome,
          foto: usuario.foto,
          media: dados.media,
          mediaType: dados.mediaType,
          data: Date.now(),
          visualizacoes: new Map()
        };

        stories.set(story.id, story);
        transmitirStory(story);
        return;
      }

      // Registro de visualização.
      if (dados.tipo === "visualizar_status") {
        const story = stories.get(dados.storyId);

        if (!story) return;

        // O autor não conta como visualizador do próprio Story.
        if (story.userId === ws.userId) return;

        // Uma pessoa só conta uma vez por Story.
        if (story.visualizacoes.has(ws.userId)) return;

        story.visualizacoes.set(ws.userId, {
          userId: ws.userId,
          nome: usuario.nome,
          foto: usuario.foto,
          data: Date.now()
        });

        transmitirVisualizacoes(story);
      }

    } catch (erro) {
      console.error("Erro ao processar mensagem:", erro);
    }
  });

  ws.on("close", () => {
    // Não apaga Stories nem visualizações ao desconectar.
    if (ws.userId) {
      const aindaConectado = Array.from(wss.clients).some(
        cliente =>
          cliente !== ws &&
          cliente.readyState === 1 &&
          cliente.userId === ws.userId
      );

      if (!aindaConectado) {
        usuarios.delete(ws.userId);
      }
    }
  });
});

server.listen(PORT, () => {
  console.log("T7 Stories rodando na porta", PORT);
});
