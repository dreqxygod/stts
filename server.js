
"use strict";

const WebSocket = require("ws");
const crypto = require("crypto");

// ==========================================
// CONFIGURAÇÕES
// ==========================================

const PORT = process.env.PORT || 10000;

const STORY_DURACAO = 24 * 60 * 60 * 1000;

// Limites de dados
const MAX_PAYLOAD = 20 * 1024 * 1024;
const MAX_MEDIA_SIZE = 10 * 1024 * 1024;
const MAX_FOTO_SIZE = 8 * 1024 * 1024;

const servidor = new WebSocket.Server({
  port: PORT,
  maxPayload: MAX_PAYLOAD
});

// ==========================================
// ARMAZENAMENTO EM MEMÓRIA
// ==========================================

// userId => { nome, foto, sockets }
const usuarios = new Map();

// storyId => story
const stories = new Map();

// ==========================================
// FUNÇÕES AUXILIARES
// ==========================================

function enviar(ws, dados) {
  if (ws.readyState !== WebSocket.OPEN) return;

  try {
    ws.send(JSON.stringify(dados));
  } catch (erro) {
    console.error("[T7 Stories] Erro ao enviar:", erro.message);
  }
}

function nomeValido(nome) {
  if (typeof nome !== "string") return "Visitante";

  return nome.trim().slice(0, 80) || "Visitante";
}

function fotoValida(foto) {
  if (typeof foto !== "string") return "";

  if (foto.length > MAX_FOTO_SIZE) return "";

  if (
    foto.startsWith("data:image/") ||
    foto.startsWith("https://") ||
    foto.startsWith("http://")
  ) {
    return foto;
  }

  return "";
}

function mediaValida(media, mediaType) {
  if (typeof media !== "string") return false;

  if (media.length > MAX_MEDIA_SIZE) return false;

  if (mediaType === "image") {
    return /^data:image\/[a-zA-Z0-9.+-]+;base64,/i.test(media);
  }

  if (mediaType === "video") {
    return /^data:video\/[a-zA-Z0-9.+-]+;base64,/i.test(media);
  }

  return false;
}

function usuarioDoSocket(ws) {
  if (!ws.userId) return null;

  return usuarios.get(ws.userId) || null;
}

// ==========================================
// DADOS DE UM STORY
// ==========================================

function dadosStory(story, paraDono = false) {
  return {
    id: story.id,
    userId: story.userId,
    nome: story.nome,
    foto: story.foto,
    media: story.media,
    mediaType: story.mediaType,
    data: story.data,

    totalVisualizacoes: story.visualizacoes.length,

    // Somente o dono recebe os dados de quem visualizou.
    visualizacoes: paraDono
      ? story.visualizacoes.map(v => ({
          userId: v.userId,
          nome: v.nome,
          foto: v.foto,
          data: v.data
        }))
      : []
  };
}

// ==========================================
// ENVIAR LISTA DE STORIES
// ==========================================

function enviarLista(ws) {
  const storiesLista = [];

  for (const story of stories.values()) {
    const paraDono = story.userId === ws.userId;

    storiesLista.push(
      dadosStory(story, paraDono)
    );
  }

  enviar(ws, {
    tipo: "lista_status",
    stories: storiesLista
  });
}

// ==========================================
// TRANSMITIR NOVO STORY
// ==========================================

function transmitirStory(story) {
  for (const cliente of servidor.clients) {
    if (cliente.readyState !== WebSocket.OPEN) continue;

    const paraDono = cliente.userId === story.userId;

    enviar(cliente, {
      tipo: "novo_status",
      story: dadosStory(story, paraDono)
    });
  }
}

// ==========================================
// ATUALIZAR VISUALIZAÇÕES
// ==========================================

function transmitirVisualizacoes(story) {
  for (const cliente of servidor.clients) {
    if (cliente.readyState !== WebSocket.OPEN) continue;

    const paraDono = cliente.userId === story.userId;

    enviar(cliente, {
      tipo: "atualizar_visualizacoes",
      storyId: story.id,
      totalVisualizacoes: story.visualizacoes.length,

      // Dados privados enviados somente ao autor.
      visualizacoes: paraDono
        ? story.visualizacoes.map(v => ({
            userId: v.userId,
            nome: v.nome,
            foto: v.foto,
            data: v.data
          }))
        : []
    });
  }
}

// ==========================================
// REGISTRAR / ATUALIZAR USUÁRIO
// ==========================================

function conectarUsuario(ws, dados) {
  if (
    typeof dados.userId !== "string" ||
    dados.userId.length > 128 ||
    !dados.userId.trim()
  ) {
    enviar(ws, {
      tipo: "erro",
      mensagem: "Identificação de usuário inválida."
    });
    return;
  }

  const userId = dados.userId.trim();

  const nome = nomeValido(dados.nome);
  const foto = fotoValida(dados.foto);

  let usuario = usuarios.get(userId);

  if (!usuario) {
    usuario = {
      nome,
      foto,
      sockets: new Set()
    };

    usuarios.set(userId, usuario);
  } else {
    usuario.nome = nome;
    usuario.foto = foto;
  }

  usuario.sockets.add(ws);
  ws.userId = userId;

  console.log(
    `[T7 Stories] Usuário conectado: ${nome} (${userId})`
  );

  // Atualiza nome e foto nos Stories já publicados.
  for (const story of stories.values()) {
    if (story.userId === userId) {
      story.nome = nome;
      story.foto = foto;
    }

    // Atualiza também os dados do visualizador.
    for (const visualizacao of story.visualizacoes) {
      if (visualizacao.userId === userId) {
        visualizacao.nome = nome;
        visualizacao.foto = foto;
      }
    }
  }

  // Envia a lista inicial para quem acabou de conectar.
  enviarLista(ws);

  // Se o perfil mudou, atualiza os Stories existentes
  // para todos os clientes conectados.
  for (const story of stories.values()) {
    if (story.userId === userId) {
      transmitirStory(story);
    }
  }
}

// ==========================================
// PUBLICAR STORY
// ==========================================

function publicarStory(ws, dados) {
  const usuario = usuarioDoSocket(ws);

  if (!usuario) {
    enviar(ws, {
      tipo: "erro",
      mensagem: "Conecte-se antes de publicar."
    });
    return;
  }

  const mediaType = dados.mediaType;

  if (!mediaValida(dados.media, mediaType)) {
    enviar(ws, {
      tipo: "erro",
      mensagem: "Imagem ou vídeo inválido ou muito grande."
    });
    return;
  }

  const story = {
    id: crypto.randomUUID(),

    // A identidade vem da conexão, não do conteúdo
    // enviado no evento de publicação.
    userId: ws.userId,

    nome: usuario.nome,
    foto: usuario.foto,

    media: dados.media,
    mediaType,

    data: Date.now(),

    visualizacoes: []
  };

  stories.set(story.id, story);

  console.log(
    `[T7 Stories] Novo Story de ${story.nome}: ${story.id}`
  );

  // Transmite para todos os usuários.
  transmitirStory(story);

  // Confirma a publicação ao autor.
  enviar(ws, {
    tipo: "status_publicado",
    storyId: story.id
  });

  // Expira automaticamente depois de 24 horas.
  setTimeout(() => {
    const storyExistente = stories.get(story.id);

    if (!storyExistente) return;

    stories.delete(story.id);

    console.log(
      `[T7 Stories] Story expirado: ${story.id}`
    );

    for (const cliente of servidor.clients) {
      if (cliente.readyState !== WebSocket.OPEN) continue;

      enviar(cliente, {
        tipo: "story_expirado",
        storyId: story.id
      });
    }
  }, STORY_DURACAO);
}

// ==========================================
// REGISTRAR VISUALIZAÇÃO
// ==========================================

function visualizarStory(ws, dados) {
  const usuario = usuarioDoSocket(ws);

  if (!usuario) return;

  const story = stories.get(dados.storyId);

  if (!story) return;

  // O autor não conta como visualizador.
  if (story.userId === ws.userId) return;

  // Uma visualização por usuário em cada Story.
  const jaVisualizou = story.visualizacoes.some(
    v => v.userId === ws.userId
  );

  if (jaVisualizou) return;

  story.visualizacoes.push({
    userId: ws.userId,
    nome: usuario.nome,
    foto: usuario.foto,
    data: Date.now()
  });

  console.log(
    `[T7 Stories] ${usuario.nome} visualizou ${story.id}`
  );

  transmitirVisualizacoes(story);
}

// ==========================================
// PROCESSAR MENSAGENS
// ==========================================

function processarMensagem(ws, dados) {
  if (!dados || typeof dados !== "object") return;

  switch (dados.tipo) {

    case "conectar_usuario":
      conectarUsuario(ws, dados);
      break;

    case "publicar_status":
      publicarStory(ws, dados);
      break;

    case "visualizar_status":
      visualizarStory(ws, dados);
      break;

    default:
      enviar(ws, {
        tipo: "erro",
        mensagem: "Tipo de mensagem desconhecido."
      });
  }
}

// ==========================================
// CONEXÃO WEBSOCKET
// ==========================================

servidor.on("connection", (ws, request) => {
  console.log(
    "[T7 Stories] Nova conexão:",
    request.socket.remoteAddress
  );

  ws.on("message", (mensagem) => {
    try {
      const dados = JSON.parse(mensagem.toString());

      processarMensagem(ws, dados);

    } catch (erro) {
      console.error(
        "[T7 Stories] Erro ao processar mensagem:",
        erro.message
      );

      enviar(ws, {
        tipo: "erro",
        mensagem: "Não foi possível processar os dados."
      });
    }
  });

  ws.on("close", () => {
    const userId = ws.userId;

    if (!userId) return;

    const usuario = usuarios.get(userId);

    if (usuario) {
      usuario.sockets.delete(ws);

      // Mantém o perfil em memória para que os dados
      // dos Stories e visualizações continuem disponíveis.
    }

    console.log(
      `[T7 Stories] Conexão encerrada: ${userId}`
    );
  });

  ws.on("error", (erro) => {
    console.error(
      "[T7 Stories] Erro de conexão:",
      erro.message
    );
  });
});

// ==========================================
// INICIALIZAÇÃO
// ==========================================

servidor.on("listening", () => {
  console.log("--------------------------------");
  console.log(" T7 STORIES ONLINE");
  console.log("--------------------------------");
  console.log(` Porta: ${PORT}`);
  console.log(" WebSocket: /ws");
  console.log(" Stories: 24 horas");
  console.log(" Fotos: Base64");
  console.log(" Visualizações: em tempo real");
  console.log("--------------------------------");
});

servidor.on("error", (erro) => {
  console.error("[T7 Stories] Erro no servidor:", erro);
});

