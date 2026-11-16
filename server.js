const express = require('express');
const cors = require('cors');
const app = express();

app.use(cors());
app.use(express.json());

app.get('/', (req, res) => {
    res.status(200).send('API IsA Online');
});

// Chave da API do Google configurada nas variáveis de ambiente do Render
const API_KEY = process.env.GEMINI_API_KEY;

// Modelo configurável: pode trocar no Render (variável GEMINI_MODEL) sem mexer no código
// Se o primeiro falhar, tenta os próximos da lista (modelos Flash estáveis do Google)
const MODELS = [process.env.GEMINI_MODEL || 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-flash-latest'];

app.post('/api/chat', async (req, res) => {
  const userMessage = String(req.body.message || '').slice(0, 500);
  const siteLanguage = ['pt', 'en', 'es'].includes(req.body.siteLanguage) ? req.body.siteLanguage : 'pt';
  const idiomas = { pt: 'português do Brasil', en: 'inglês', es: 'espanhol' };

  // Histórico recente enviado pelo site (para a IsA lembrar do que já foi dito)
  const history = (Array.isArray(req.body.history) ? req.body.history : [])
    .slice(-10)
    .filter(m => m && (m.role === 'user' || m.role === 'model') && typeof m.text === 'string')
    .map(m => ({ role: m.role, parts: [{ text: m.text.slice(0, 600) }] }));

  if (!userMessage.trim()) return res.json({ reply: '...' });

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
    - Serviços (cite só se perguntarem ou se for útil, no máximo 2 ou 3 por vez): Desenvolvimento Web Fullstack, Business Intelligence e painéis, Automação de processos, Chatbots e IA, Engenharia e governança de dados, Gerenciamento de projetos, Treinamentos (ex.: Power BI) e consultoria em tecnologia para gestão pública. Atendimento por reunião remota e consultoria 1:1.
    - Agendamento: peça para enviar e-mail para isabellactlemess@gmail.com sugerindo dia e horário. Passe o e-mail uma única vez na conversa; depois só lembre que está disponível.
    - Preços: sob consulta, definidos após uma reunião de alinhamento.
    - Não dê consultoria técnica gratuita nem monte soluções detalhadas: mostre que entendeu e convide para a conversa.
    - Se perguntarem algo que você não sabe sobre a Isabella, diga que ela responde melhor por e-mail. Não invente informações.
  `;

  try {
    const body = JSON.stringify({
      system_instruction: { parts: [{ text: promptSistema }] },
      contents: [...history, { role: 'user', parts: [{ text: userMessage }] }],
      generationConfig: {
        temperature: 0.8,
        maxOutputTokens: 800 // folga para o modelo; o prompt já manda responder em 1-2 frases
      }
    });

    let data = {};
    for (const model of MODELS) {
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${API_KEY}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body
      });
      data = await response.json();
      if (!data.error && data.candidates?.[0]?.content?.parts?.[0]?.text) break;
      console.error(`ERRO GOOGLE (${model}):`, data.error ? data.error.message : JSON.stringify(data).slice(0, 300));
    }
    const botReply = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "Desculpe, ocorreu um erro ao gerar a resposta.";
    res.json({ reply: botReply });

  } catch (error) {
    console.error(error);
    res.status(500).json({ reply: 'Peço desculpa, estou com uma instabilidade técnica no momento. Por favor, envie um e-mail diretamente para a Isabella.' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Backend a rodar na porta ' + PORT));
