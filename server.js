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
const MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

app.post('/api/chat', async (req, res) => {
  const userMessage = req.body.message;
  const siteLanguage = req.body.siteLanguage || 'pt'; // Captura o idioma selecionado no site

  // "Cérebro" IsA
  const promptSistema = `
    Você é IsA, assistente de IA da Isabella Carvalho.
    Regra de ouro: Seja EXTREMAMENTE concisa, dinâmica e conversacional. Use no máximo 2 frases curtas por resposta. Nunca repita informações que já disse.
    Tom: Profissional, mas leve e direto ao ponto.
    Objetivo: Qualificar o cliente e direcionar para agendamento. NUNCA dê consultoria técnica gratuita.
    Serviços: Fullstack, BI, Automação, Dados. (Mencione apenas se o usuário perguntar).
    Como Agendar: Indique o envio de e-mail para isabellactlemess@gmail.com com sugestão de dia/horário.
    Preços: Sob consulta, definidos apenas após a reunião de alinhamento inicial.
    Idioma: Responda SEMPRE no idioma "${siteLanguage}" (pt = Português, en = Inglês, es = Espanhol).
  `;

  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: promptSistema }]
        },
        contents: [{
          role: "user",
          parts: [{ text: userMessage }]
        }]
      })
    });

    const data = await response.json();
    if (data.error) console.error('ERRO GOOGLE:', data.error.message);
    else console.log('RESPOSTA DO GOOGLE:', JSON.stringify(data, null, 2));
    const botReply = data.candidates?.[0]?.content?.parts?.[0]?.text || "Desculpe, ocorreu um erro ao gerar a resposta.";
    res.json({ reply: botReply });

  } catch (error) {
    console.error(error);
    res.status(500).json({ reply: 'Peço desculpa, estou com uma instabilidade técnica no momento. Por favor, envie um e-mail diretamente para a Isabella.' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Backend a rodar na porta ' + PORT));
