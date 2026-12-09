# IsA: back-end do chatbot do portfólio

API em **Node.js + Express** que dá vida à **IsA**, a assistente virtual do meu [portfólio](https://isamtbella.github.io). Ela conversa em português, inglês e espanhol, entende a necessidade de quem visita o site e encaminha para uma reunião comigo.

## Destaques
- **IA generativa com Google Gemini**, com prompt de sistema que define o tom, o objetivo e os limites da assistente
- **Memória de conversa:** o site envia as últimas mensagens e a IsA mantém o contexto
- **Multilíngue (PT/EN/ES)**, seguindo o idioma escolhido no site
- **Fallback entre modelos:** se um modelo estiver lotado ou falhar, tenta o próximo automaticamente
- **Health check (`/health`)** que confere se a IA está respondendo, com cache de 5 minutos; alimenta o indicador de status no site
- **Segurança:** chave da API em variável de ambiente, CORS restrito ao portfólio, limite de mensagens por IP e tamanho máximo de entrada

## Tecnologias
- Node.js
- Express
- Google Gemini API
- Render (hospedagem)

## Rotas
| Método | Rota | Descrição |
|---|---|---|
| GET | `/` | Verifica se a API está online |
| GET | `/health` | Status do servidor e da IA |
| POST | `/api/chat` | Envia uma mensagem para a IsA |

Exemplo de chamada:
```json
POST /api/chat
{
  "message": "Preciso de um painel em Power BI",
  "siteLanguage": "pt",
  "history": [{ "role": "user", "text": "Oi!" }, { "role": "model", "text": "Oi! Como posso te chamar?" }]
}
```

## Como rodar
```bash
git clone https://github.com/isamtbella/isa-back.git
cd isa-back
npm install
cp .env.example .env   # coloque sua GEMINI_API_KEY
node server.js
```
> Requer Node.js 18 ou superior.

## Variáveis de ambiente
| Variável | Obrigatória | Descrição |
|---|---|---|
| `GEMINI_API_KEY` | Sim | Chave da API do Google Gemini |
| `GEMINI_MODEL` | Não | Modelo preferido |
| `ALLOWED_ORIGINS` | Não | Sites autorizados a chamar a API (separados por vírgula) |
| `RATE_LIMIT_PER_MIN` | Não | Mensagens por minuto por IP (padrão: 15) |
| `PORT` | Não | Porta do servidor (padrão: 3000) |


## Pergunte ao Dado Fácil

Rota `POST /api/dado-facil/perguntar` (arquivo `dadofacil.js`), usada pela página https://dado-facil.vercel.app/pergunte/.
Funciona como um RAG simples: descobre o estado, a capital ou a cidade (índice montado dos arquivos de enchentes e secas, que trazem quase todos os municípios) e os temas da pergunta, baixa os JSON que o site
já publica, recorta só o pedaço daquele lugar e pede ao Gemini uma resposta usando apenas esses números, com o link da página.

Variáveis no Render:
- `GEMINI_API_KEY_DADOFACIL` (obrigatória): chave do Gemini de **outro projeto** no Google AI Studio, para não dividir a cota com a IsA. Sem ela, a rota responde que o chat está sendo configurado, e a IsA não é afetada.
- `DADOFACIL_LIMITE_DIA` (padrão 300): perguntas por dia.
- `DADOFACIL_ORIGINS` (padrão `https://dado-facil.vercel.app`): sites que podem chamar a rota. A IsA continua só com `ALLOWED_ORIGINS`.

## Servidor acordado

O workflow "Manter a IsA acordada", no repositório do portfólio (isamtbella.github.io), chama o servidor a cada 10 minutos
para o Render gratuito não desligar. As páginas da IsA e do Dado Fácil também chamam o servidor assim que abrem.
