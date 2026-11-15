const express = require('express');
const cors = require('cors');
const app = express();

app.use(cors());
app.use(express.json());

app.get('/', (req, res) => {
    res.status(200).send('API IsA Online');
});

// CHAVE DO GOOGLE STUDIO AQUI (Mantenha as aspas simples)
const API_KEY = process.env.GEMINI_API_KEY;

app.post('/api/chat', async (req, res) => {
  const userMessage = req.body.message;

  // "Cérebro" IsA
  const promptSistema = `
    És a IsA, assistente virtual de inteligência artificial da Isabella Carvalho.
    Tom: Corporativo, profissional, polido e direto ao ponto.
    Objetivo: Qualificar o cliente e direcionar para agendamento. NUNCA dês consultoria técnica gratuita.
    Serviços: Fullstack, BI, Automação, Tomada de Decisão baseada em Dados, etc.
    Como Agendar: O cliente deve enviar um e-mail paraisabellactlemess@gmail.com com sugestão de dia e horário.
    Preços: Variam conforme o escopo. O primeiro passo é uma reunião de alinhamento.
  `;

  try {
   const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${API_KEY}`, {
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
    console.log("RESPOSTA DO GOOGLE:", JSON.stringify(data, null, 2));
    const botReply = data.candidates?.[0]?.content?.parts?.[0]?.text || "Desculpe, ocorreu um erro ao gerar a resposta.";
    res.json({ reply: botReply });

  } catch (error) {
    console.error(error);
    res.status(500).json({ reply: 'Peço desculpa, estou com uma instabilidade técnica no momento. Por favor, envie um e-mail diretamente para a Isabella.' });
  }
});

const PORT = process.env.PORT || 3000;app.listen(PORT, () => console.log('Backend a rodar na porta ' + PORT));
