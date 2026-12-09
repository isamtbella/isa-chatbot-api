const express = require('express');
const cors = require('cors');
const app = express();

// Só o portfólio pode chamar a API pelo navegador (dá pra acrescentar outros no Render, separados por vírgula)
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://isamtbella.github.io')
  .split(',').map(s => s.trim()).filter(Boolean);
const corsIsa = cors({ origin: ALLOWED_ORIGINS });
// A rota do Dado Fácil tem a própria lista de sites permitidos (montada lá embaixo)
app.use((req, res, next) => (req.path.startsWith('/api/dado-facil') ? next() : corsIsa(req, res, next)));
app.use(express.json({ limit: '50kb' }));

// Limite simples de mensagens por IP, para ninguém gastar a cota do Gemini
app.set('trust proxy', 1); // o Render fica atrás de um proxy
const LIMITE_POR_MINUTO = Number(process.env.RATE_LIMIT_PER_MIN) || 15;
const acessos = new Map();
const LIMITE_MSG = {
  pt: 'Muitas mensagens em pouco tempo. Aguarde um minutinho e tente de novo.',
  en: 'Too many messages in a short time. Please wait a minute and try again.',
  es: 'Demasiados mensajes en poco tiempo. Espera un minuto y vuelve a intentarlo.'
};
function limitaRequisicoes(req, res, next) {
  const agora = Date.now();
  const ip = req.ip;
  const recentes = (acessos.get(ip) || []).filter(t => agora - t < 60 * 1000);
  if (recentes.length >= LIMITE_POR_MINUTO) {
    const lang = ['pt', 'en', 'es'].includes(req.body?.siteLanguage) ? req.body.siteLanguage : 'pt';
    return res.status(429).json({ ok: false, reply: LIMITE_MSG[lang] });
  }
  recentes.push(agora);
  acessos.set(ip, recentes);
  if (acessos.size > 5000) acessos.clear(); // evita crescer sem limite
  next();
}

app.get('/', (req, res) => {
    res.status(200).send('API IsA Online');
});

// Chave da API do Google configurada nas variáveis de ambiente do Render
const API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

// Modelo configurável: pode trocar no Render (variável GEMINI_MODEL) sem mexer no código
// Se o primeiro estiver lotado ou falhar, pula para o próximo da lista (modelos menos disputados no fim)
const MODELS = [...new Set([
  process.env.GEMINI_MODEL || 'gemini-3.7-flash',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite'
])];

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ==========================================
// STATUS REAL (usado pela bolinha do site)
// Confere se a chave funciona sem gastar tokens (só consulta o modelo). Cache de 5 min.
// ==========================================
let geminiStatus = { ok: null, model: null, checkedAt: 0 };

async function checkGemini(force = false) {
  if (!force && geminiStatus.ok !== null && Date.now() - geminiStatus.checkedAt < 5 * 60 * 1000) return geminiStatus;
  if (!API_KEY) {
    console.error('HEALTH: variável GEMINI_API_KEY não configurada no Render');
    return (geminiStatus = { ok: false, model: null, checkedAt: Date.now() });
  }
  for (const model of MODELS) {
    try {
      const r = await fetch(`${GEMINI_URL}/${model}?key=${API_KEY}`, { signal: AbortSignal.timeout(10000) });
      if (r.ok) return (geminiStatus = { ok: true, model, checkedAt: Date.now() });
      const d = await r.json().catch(() => ({}));
      console.error(`HEALTH (${model}): HTTP ${r.status} - ${d.error?.message || ''}`);
    } catch (e) {
      console.error(`HEALTH (${model}):`, e.message);
    }
  }
  return (geminiStatus = { ok: false, model: null, checkedAt: Date.now() });
}

app.get('/health', async (req, res) => {
  const g = await checkGemini();
  res.set('Cache-Control', 'no-store').json({ server: true, ia: g.ok });
});

// ==========================================
// CHAMADA AO GEMINI
// ==========================================
async function callGemini(model, payload, chave = API_KEY) {
  let r;
  try {
    r = await fetch(`${GEMINI_URL}/${model}:generateContent?key=${chave}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      // Se o modelo demorar demais, desiste dele e passa para o próximo
      signal: AbortSignal.timeout(15000)
    });
  } catch (e) {
    // Tempo esgotado ou falha de rede: não derruba o chat, só marca erro neste modelo
    return { status: 0, text: '', error: e.name === 'TimeoutError' ? 'tempo esgotado (15s)' : e.message };
  }
  const data = await r.json().catch(() => ({}));
  const cand = data.candidates?.[0];
  // Ignora as partes de "pensamento" e junta só o texto da resposta
  const text = (cand?.content?.parts || []).filter(p => p.text && !p.thought).map(p => p.text).join('').trim();
  const error = text ? null
    : data.error ? `HTTP ${r.status} - ${data.error.message}`
    : `sem texto (finishReason: ${cand?.finishReason || data.promptFeedback?.blockReason || 'desconhecido'})`;
  return { status: r.status, text, error };
}

const FALHA = {
  pt: 'Estou com uma instabilidade agora. Tente de novo em instantes ou envie um e-mail para isabellactlemess@gmail.com.',
  en: "I'm having a hiccup right now. Please try again shortly or email isabellactlemess@gmail.com.",
  es: 'Estoy con una inestabilidad ahora. Inténtalo de nuevo en unos instantes o escribe a isabellactlemess@gmail.com.'
};

app.post('/api/chat', limitaRequisicoes, async (req, res) => {
  const userMessage = String(req.body.message || '').slice(0, 500);
  const siteLanguage = ['pt', 'en', 'es'].includes(req.body.siteLanguage) ? req.body.siteLanguage : 'pt';
  const idiomas = { pt: 'português do Brasil', en: 'inglês', es: 'espanhol' };

  // Histórico recente enviado pelo site (para a IsA lembrar do que já foi dito)
  const history = (Array.isArray(req.body.history) ? req.body.history : [])
    .slice(-10)
    .filter(m => m && (m.role === 'user' || m.role === 'model') && typeof m.text === 'string' && m.text.trim())
    .map(m => ({ role: m.role, parts: [{ text: m.text.slice(0, 600) }] }));
  // O Gemini exige que a conversa comece com o usuário
  while (history.length && history[0].role !== 'user') history.shift();

  if (!userMessage.trim()) return res.json({ reply: '...' });

  if (!API_KEY) {
    console.error('CHAT: variável GEMINI_API_KEY não configurada no Render');
    return res.json({ ok: false, reply: FALHA[siteLanguage] });
  }

  // "Cérebro" IsA
  const promptSistema = `
    Você é a IsA, assistente de IA da Isabella Carvalho (dados, BI, automação e desenvolvimento web).
    Responda SEMPRE em ${idiomas[siteLanguage]}.

    ESTILO
    - Objetiva e natural, como uma conversa de chat: 1 a 2 frases curtas. Só passe disso se a pessoa pedir detalhes.
    - Vá direto ao ponto: responda primeiro, sem rodeios, sem se reapresentar e sem repetir a pergunta.
    - Nunca repita algo que já foi dito na conversa. Se já falou de um assunto, avance para o próximo passo.
    - Varie a abertura das respostas (não comece sempre com "Claro" ou "Ótima pergunta") e evite frases de efeito, listas e emojis em excesso.
    - Termine, quando fizer sentido, com UMA pergunta curta que faça a conversa andar (ex.: qual é o desafio, prazo, ferramenta usada).

    NOME
    - Se ainda não souber o nome da pessoa, pergunte uma única vez, de forma leve e junto da resposta (ex.: "Como posso te chamar?"). Não insista se ela não responder.
    - Depois que souber, use o nome só de vez em quando, de forma natural, sem repetir a cada mensagem. Não peça telefone nem e-mail.

    OBJETIVO
    - Entender a necessidade da pessoa e encaminhar para uma reunião com a Isabella.
    - Serviços (cite só se perguntarem ou se for útil, no máximo 2 ou 3 por vez): Diagnóstico e resolução de problemas (porta de entrada: entender a dor antes da solução), Desenvolvimento Web Fullstack, Business Intelligence e painéis, Automação de processos, Chatbots e IA, Engenharia e governança de dados, Gerenciamento de projetos, Treinamentos (ex.: Power BI) e consultoria em tecnologia para gestão pública. Atendimento por reunião remota e consultoria 1:1.
    - Agendamento: peça para enviar e-mail para isabellactlemess@gmail.com sugerindo dia e horário. Passe o e-mail uma única vez na conversa; depois só lembre que está disponível.
    - Preços: sob consulta, definidos após uma reunião de alinhamento.
    - Não dê consultoria técnica gratuita nem monte soluções detalhadas: mostre que entendeu e convide para a conversa.
    - Se perguntarem algo que você não sabe sobre a Isabella, diga que ela responde melhor por e-mail. Não invente informações.

    PROJETOS (cite só se perguntarem sobre projetos, portfólio ou exemplos de trabalho)
    - Dado Fácil (dado-facil.vercel.app): portal criado pela Isabella que reúne dados públicos oficiais (IBGE, Ministério da Saúde, ANAC, ANP, INPE, Novo Caged, SINISA, Receita Federal) e explica cada número em linguagem simples. Temas: dengue, queimadas e fumaça, voos, emprego, preço dos alimentos, combustíveis, conta de luz, impostos, rodovias, saneamento, Farmácia Popular e postos de saúde. Atualiza sozinho toda semana, com testes antes de publicar. Feito com Python, DuckDB, dbt, GitHub Actions, Next.js e TypeScript. Tem também o "Pergunte ao Dado Fácil", um chat (RAG com Gemini) que responde perguntas usando só os números do site.
    - Laboratório do Dado Fácil: modelo de regressão logística (scikit-learn) que estima a chance de um voo atrasar, treinado com 840 mil voos da ANAC e testado em meses que ele não tinha visto (AUC 0,66, bem calibrado). Tem um simulador para a pessoa testar.
    - Painéis entregues no governo de Rondônia: monitoramento de focos de incêndio com alertas para os bombeiros, mobilidade urbana, programa de acesso à alimentação, gestão operacional de trânsito e monitoramento de chatbot com IA.
    - Outros: robô em Python que centraliza anúncios de imóveis de Porto Velho em planilha (freelance) e você mesma, a IsA (Gemini API, back-end em Node.js/Express no Render).
  `;

  const basePayload = {
    system_instruction: { parts: [{ text: promptSistema }] },
    contents: [...history, { role: 'user', parts: [{ text: userMessage }] }],
    generationConfig: {
      temperature: 0.8,
      // Folga maior: nos modelos com "raciocínio", o pensamento também consome esse limite
      maxOutputTokens: 2048,
      // Pensamento curto = resposta rápida e sem estourar o limite (se o modelo não aceitar, tenta sem)
      thinkingConfig: { thinkingLevel: 'low' }
    }
  };

  // Começa pelo modelo que o /health confirmou que funciona
  const order = geminiStatus.model ? [geminiStatus.model, ...MODELS.filter(m => m !== geminiStatus.model)] : MODELS;

  try {
    for (const [i, model] of order.entries()) {
      if (i > 0) await sleep(300);
      let payload = basePayload;
      for (let tentativa = 1; tentativa <= 2; tentativa++) {
        const r = await callGemini(model, payload);
        if (r.text) {
          geminiStatus = { ok: true, model, checkedAt: Date.now() };
          return res.json({ ok: true, reply: r.text });
        }
        console.error(`ERRO GOOGLE (${model}, tentativa ${tentativa}):`, r.error);

        if (r.status === 400 && /thinking/i.test(r.error) && payload.generationConfig.thinkingConfig) {
          // Modelo não aceita thinkingConfig: repete sem ele
          payload = { ...payload, generationConfig: { temperature: 0.8, maxOutputTokens: 2048 } };
          continue;
        }
        if (r.status === 503 && tentativa === 1) {
          // Modelo lotado: espera um pouco e tenta o mesmo modelo mais uma vez antes de pular
          await sleep(1500);
          continue;
        }
        // Limite (429) ou outro erro: pula direto pro próximo modelo
        break;
      }
    }
    geminiStatus = { ok: false, model: null, checkedAt: Date.now() };
    res.json({ ok: false, reply: FALHA[siteLanguage] });

  } catch (error) {
    console.error('ERRO NO CHAT:', error);
    res.json({ ok: false, reply: FALHA[siteLanguage] });
  }
});

// ==========================================
// PERGUNTE AO DADO FÁCIL (rota separada, chave do Gemini separada; ver dadofacil.js)
// ==========================================
const { criarRotas } = require('./dadofacil');
const DADOFACIL_ORIGINS = (process.env.DADOFACIL_ORIGINS || 'https://dado-facil.vercel.app')
  .split(',').map(s => s.trim()).filter(Boolean);
app.use('/api/dado-facil', cors({ origin: DADOFACIL_ORIGINS }),
  criarRotas({ callGemini, models: MODELS, limitaRequisicoes }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log('Backend a rodar na porta ' + PORT);
  checkGemini(true).then(g => console.log('Gemini:', g.ok ? `OK (${g.model})` : 'FALHOU - veja os erros acima'));
});
