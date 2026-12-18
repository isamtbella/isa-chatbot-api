// ==========================================
// "PERGUNTE AO DADO FÁCIL"
// Responde perguntas com os números publicados no site Dado Fácil (dado-facil.vercel.app).
// Funciona como um RAG simples:
//   1. descobre o lugar (estado ou cidade, pelo /cidade/indice.json) e os temas da pergunta;
//   2. busca os números da página da cidade (/cidade/<uf>/<cidade>/dados.json) e os arquivos JSON
//      que o site já publica, recortando só o pedaço daquele lugar;
//   3. manda esse recorte para o Gemini com a instrução de responder SÓ com ele, citando a página.
// Usa uma chave do Gemini SEPARADA (GEMINI_API_KEY_DADOFACIL), para não gastar a cota da IsA,
// e um limite de perguntas por dia (DADOFACIL_LIMITE_DIA).
// ==========================================
const express = require('express');

const SITE = process.env.DADOFACIL_SITE || 'https://dado-facil.vercel.app';
const API_KEY = process.env.GEMINI_API_KEY_DADOFACIL;
const LIMITE_DIA = Number(process.env.DADOFACIL_LIMITE_DIA) || 300;
const MAX_CONTEXTO = 14000; // caracteres de dados mandados ao modelo

// [sigla, nome, código IBGE do estado, capital, código IBGE da capital, aeroporto da capital (ICAO)]
const ESTADOS = [
  ['AC', 'Acre', '12', 'Rio Branco', '1200401', 'SBRB'], ['AL', 'Alagoas', '27', 'Maceió', '2704302', 'SBMO'],
  ['AP', 'Amapá', '16', 'Macapá', '1600303', 'SBMQ'], ['AM', 'Amazonas', '13', 'Manaus', '1302603', 'SBEG'],
  ['BA', 'Bahia', '29', 'Salvador', '2927408', 'SBSV'], ['CE', 'Ceará', '23', 'Fortaleza', '2304400', 'SBFZ'],
  ['DF', 'Distrito Federal', '53', 'Brasília', '5300108', 'SBBR'], ['ES', 'Espírito Santo', '32', 'Vitória', '3205309', 'SBVT'],
  ['GO', 'Goiás', '52', 'Goiânia', '5208707', 'SBGO'], ['MA', 'Maranhão', '21', 'São Luís', '2111300', 'SBSL'],
  ['MT', 'Mato Grosso', '51', 'Cuiabá', '5103403', 'SBCY'], ['MS', 'Mato Grosso do Sul', '50', 'Campo Grande', '5002704', 'SBCG'],
  ['MG', 'Minas Gerais', '31', 'Belo Horizonte', '3106200', 'SBCF'], ['PA', 'Pará', '15', 'Belém', '1501402', 'SBBE'],
  ['PB', 'Paraíba', '25', 'João Pessoa', '2507507', 'SBJP'], ['PR', 'Paraná', '41', 'Curitiba', '4106902', 'SBCT'],
  ['PE', 'Pernambuco', '26', 'Recife', '2611606', 'SBRF'], ['PI', 'Piauí', '22', 'Teresina', '2211001', 'SBTE'],
  ['RJ', 'Rio de Janeiro', '33', 'Rio de Janeiro', '3304557', 'SBGL'], ['RN', 'Rio Grande do Norte', '24', 'Natal', '2408102', 'SBSG'],
  ['RS', 'Rio Grande do Sul', '43', 'Porto Alegre', '4314902', 'SBPA'], ['RO', 'Rondônia', '11', 'Porto Velho', '1100205', 'SBPV'],
  ['RR', 'Roraima', '14', 'Boa Vista', '1400100', 'SBBV'], ['SC', 'Santa Catarina', '42', 'Florianópolis', '4205407', 'SBFL'],
  ['SP', 'São Paulo', '35', 'São Paulo', '3550308', 'SBGR'], ['SE', 'Sergipe', '28', 'Aracaju', '2800308', 'SBAR'],
  ['TO', 'Tocantins', '17', 'Palmas', '1721000', 'SBPJ'],
];

// Temas: palavras que indicam o tema, arquivos do site e a página que o usuário deve abrir
const TEMAS = [
  { nome: 'Dengue e chikungunya', pagina: '/saude/arboviroses/', palavras: ['dengue', 'chikungunya', 'mosquito', 'aedes', 'arbovirose', 'zika'],
    arquivos: ['arboviroses/situacao.json', 'laboratorio/dengue.json'] },
  { nome: 'Queimadas e fumaça', pagina: '/meio-ambiente/queimadas/', palavras: ['queimada', 'fogo', 'foco', 'fumaca', 'incendio', 'qualidade do ar', 'poluicao'],
    arquivos: ['queimadas/resumo.json', 'queimadas/ar.json', 'laboratorio/queimadas.json'] },
  { nome: 'Voos', pagina: '/transporte/voos/', palavras: ['voo', 'aviao', 'aeroporto', 'atraso', 'cancelad', 'companhia aerea'],
    arquivos: ['voos/resumo.json', 'laboratorio/atraso_voos.json'] },
  { nome: 'Conta de luz', pagina: '/energia/reservatorios/', palavras: ['luz', 'energia', 'bandeira', 'reservatorio', 'tarifa', 'kwh', 'hidreletric'],
    arquivos: ['energia/resumo.json', 'energia/tarifas.json', 'laboratorio/bandeira.json'] },
  { nome: 'Emprego', pagina: '/trabalho/emprego/', palavras: ['emprego', 'vaga', 'caged', 'trabalho', 'contrata', 'demiss', 'carteira assinada'],
    arquivos: ['emprego/resumo.json'] },
  { nome: 'Alimentos', pagina: '/alimentacao/precos/', palavras: ['alimento', 'comida', 'mercado', 'feira', 'arroz', 'feijao', 'carne', 'leite', 'cafe', 'cesta'],
    arquivos: ['alimentos/resumo.json'] },
  { nome: 'Combustíveis', pagina: '/combustiveis/precos/', palavras: ['gasolina', 'diesel', 'etanol', 'combustivel', 'posto', 'gas de cozinha', 'botijao', 'glp', 'alcool'],
    arquivos: ['combustiveis/resumo.json'] },
  { nome: 'Rodovias', pagina: '/transporte/rodovias/', palavras: ['rodovia', 'estrada', 'acidente', 'br-', 'transito', 'prf'],
    arquivos: ['rodovias/resumo.json', 'laboratorio/acidentes.json'] },
  { nome: 'Saneamento', pagina: '/saneamento/', palavras: ['esgoto', 'saneamento', 'agua', 'lixo', 'coleta'],
    arquivos: ['saneamento/resumo.json'], nota: 'Meta em lei (Marco Legal do Saneamento, Lei 14.026/2020): até 31/12/2033, 99% da população com água potável e 90% com coleta e tratamento de esgoto. Quando perguntarem se está bom, se falta muito ou sobre a meta, compare: água da rede com 99% e esgoto em rede com 90%, dizendo quantos pontos faltam ou que já alcança. Avise que o Censo 2022 mostra a ligação à rede, não o tratamento do esgoto. Não culpe governos nem empresas.' },
  { nome: 'Enchentes e secas', pagina: '/meio-ambiente/desastres/', palavras: ['enchente', 'seca', 'estiagem', 'alagamento', 'inundac', 'desastre', 'chuva', 'deslizamento', 'enxurrada', 'defesa civil', 'cemaden', 'falta de chuva', 'el nino'],
    arquivos: ['desastres/resumo.json'], nota: 'Desastres: registros da Defesa Civil (Atlas Digital de Desastres), passado. Seca agora: Índice Integrado de Seca do Cemaden (IIS3, últimos 3 meses de chuva, umidade do solo e vegetação), classes 1 = seca excepcional, 2 = extrema, 3 = severa, 4 = moderada, 5 = fraca, 6 = normal; "em seca" no site = moderada ou pior (1 a 4). Seca é em relação ao normal de cada lugar, não é falta de água na torneira. Diga o mês do dado. Não faça previsão do tempo nem de chuva.' },
  { nome: 'Dólar e inflação', pagina: '/economia/dolar-e-inflacao/', palavras: ['dolar', 'inflacao', 'ipca', 'cambio', 'preco subiu', 'carestia'],
    arquivos: ['economia/dolar_inflacao.json'],
    nota: 'O dólar do site é a PTAX, cotação oficial do Banco Central calculada uma vez por dia (média do mercado entre 10h e 13h de Brasília). Diga que é a PTAX e que o valor em tempo real (Google, bancos) pode ser diferente depois desse horário. Inflação: a meta do CMN é 3% com tolerância de 1,5 ponto (1,5% a 4,5%), conferida todo mês pelo IPCA acumulado em 12 meses (ipca.meta); diga se var_12m está abaixo, dentro ou acima da faixa, sem prever juros nem culpar governos.' },
  // rios: as estações do estado e a previsão do Laboratório entram por montarContexto (o arquivo do Lab é grande)
  { nome: 'Nível dos rios', pagina: '/meio-ambiente/rios/', palavras: [' rio ', ' rios ', 'nivel do rio', 'cheia', 'vazante', 'cota do rio', 'regua', 'rio vai subir', 'rio subindo', 'rio descendo'],
    arquivos: ['rios/resumo.json'] },
  // unidades: a lista da cidade (ubs/m/<código>.json) entra por montarContexto
  { nome: 'Unidades de saúde', pagina: '/saude/postos-de-saude/', palavras: ['posto de saude', 'postos de saude', 'postinho', 'ubs', 'upa', 'pronto socorro', 'pronto-socorro', 'hospital', 'caps', 'hemocentro', 'doar sangue', 'unidade de saude', 'unidades de saude', 'atendimento do sus', 'pelo sus', 'clinica da familia', 'usf'],
    arquivos: ['ubs/resumo.json'], nota: 'Não existe regra federal de postos por morador. Se perguntarem quantos postos deveria ter: a PNAB 2017 conta por equipe (cada equipe de Saúde da Família cuida de 2.000 a 3.500 pessoas, até 4 equipes por posto); na PNAB 2011 a referência era um posto com Saúde da Família para até 12 mil moradores. O site não tem o número de equipes: não conclua se o lugar tem postos de menos.' },
  // calor: a capital da pergunta entra por montarContexto (o arquivo tem as 27)
  { nome: 'Temperatura', pagina: '/meio-ambiente/temperatura/', palavras: ['calor', 'quente', 'temperatura', 'sensacao termica', 'graus', 'onda de calor', 'esquentando', 'aquecimento', 'frio', 'friagem', 'gelad', 'geada', 'onda de frio', 'esfriando'],
    arquivos: [] },
  // desmatamento: o estado e a cidade entram por montarContexto
  { nome: 'Desmatamento', pagina: '/meio-ambiente/desmatamento/', palavras: ['desmat', 'prodes', 'deter', 'floresta', 'derrubada', 'corte raso', 'garimpo', 'mineracao ilegal'],
    arquivos: [] },
  // comparar: os rankings dos estados entram por montarContexto
  { nome: 'Comparar estados', pagina: '/comparar/', palavras: ['ranking', 'compar', 'qual estado', 'quais estados', 'que estado', 'em que lugar', 'posicao', 'mais cara do brasil', 'mais caro do brasil', 'pior estado', 'melhor estado', ' versus ', ' x '],
    arquivos: [] },
  // laboratório dos estados: pares e parecidos entram por montarContexto
  { nome: 'O que anda junto e estados parecidos (Laboratório)', pagina: '/laboratorio/o-que-anda-junto/', palavras: ['anda junto', 'andam juntos', 'correlac', 'tem relacao', 'relacao entre', 'estado parecido', 'estados parecidos', 'parecido com', 'parecidos com', 'mais parecido', 'semelhante', 'perfil parecido'],
    arquivos: [], nota: 'Andar junto não é causa: dois temas podem subir juntos por causa de uma terceira coisa. Com 27 estados, só relações fortes passam no teste. Não use as palavras rho nem distância: diga a força em palavras (abaixo de 0,2 quase nenhuma, até 0,4 fraca, até 0,7 moderada, acima forte) e se é no mesmo sentido ou contrário; a distância dos estados parecidos vira "diferença média de N posições em 100" (distância × 100, sem casas decimais). Em pergunta sobre estados parecidos, o link é /laboratorio/estados-parecidos/.' },
  { nome: 'Frota de veículos', pagina: '/transporte/frota/', palavras: ['frota', 'veiculos', 'veiculo', 'carros', 'quantos carros', 'motos', 'motocicleta', 'carro eletrico', 'carros eletricos', 'eletricos', 'hibrido', 'hibridos', 'detran', 'emplacad', 'renavam', 'caminhoes', 'onibus'],
    arquivos: ['frota/resumo.json'], nota: 'Senatran (Renavam): frota REGISTRADA no mês "mes", no município do endereço do dono (inclui veículos parados não baixados). total; automoveis = carros; motos = motocicleta+motoneta+ciclomotor; caminhonetes = caminhonete+camioneta+utilitário; caminhoes; onibus = ônibus+micro-ônibus; eletricos = elétricos e híbridos; por_mil e carros_por_mil = por mil moradores (Censo 2022); ha_um_ano = frota no mesmo mês do ano anterior; anual = [ano, frota em dezembro] (só anos publicados). IPVA, multas e licenciamento: Detran do estado.' },
  { nome: 'Internet e celular', pagina: '/sociedade/internet/', palavras: ['internet', 'banda larga', 'fibra', 'wi-fi', 'wifi', 'provedor', 'provedores', 'operadora', 'operadoras', 'celular', 'linhas moveis', 'chip', 'anatel', 'velocidade da internet', 'mbps', '4g', '5g'],
    arquivos: ['internet/resumo.json'], nota: 'Anatel. acessos = assinaturas de internet fixa (casas e empresas) no mês "mes"; por100 = acessos por 100 moradores (Censo 2022); fibra = % por fibra óptica (FTTH/FTTB); rapida = % acima de 34 Mbps (faixa mais alta divulgada); empresas = prestadoras com acesso; principais = [empresa, % dos acessos]; densidade_fixa e densidade_movel = [mês, acessos por 100 habitantes] calculadas pela Anatel (null = mês sem dado: a Anatel não publicou a internet fixa de 2023 a nov/2025 e publicou valores errados de dez/2025 a mar/2026, que o site tirou; não invente valor para esses meses); celular_por100 = linhas de celular por 100 habitantes (passa de 100 porque há quem tenha mais de um chip). Não há dado de celular por município. Não recomende empresa. Reclamação: primeiro a empresa, depois Anatel 1331 ou consumidor.gov.br.' },
  { nome: 'Bolsa Família', pagina: '/sociedade/bolsa-familia/', palavras: ['bolsa familia', 'bolsa-familia', 'auxilio brasil', 'cadunico', 'cad unico', 'cadastro unico', 'transferencia de renda', 'beneficio social', 'programa social', ' nis ', 'caixa tem'],
    arquivos: ['bolsa-familia/resumo.json'], nota: 'MDS, MI Social / VIS DATA, folha de pagamento do mês "mes". familias = famílias que receberam; pessoas = pessoas nessas famílias; valor = total pago no mês (R$); medio = valor ÷ famílias (R$ por família); por100 = pessoas por 100 moradores (Censo 2022); variacao12 = % de mudança nas famílias contra o mesmo mês do ano anterior; serie = [mês, famílias, valor]. São totais por município, sem dados de pessoas: não consulte nem diga se alguém recebe. Para entrar: Cadastro Único no CRAS da prefeitura; datas e situação: app Bolsa Família ou Caixa Tem; dúvidas: telefone 121. Não opine se o programa é bom ou ruim nem se o número é alto ou baixo; compare só com o estado/Brasil quando perguntarem.' },
  { nome: 'Transporte público', pagina: '/transporte/transporte-publico/', palavras: ['passagem de onibus', 'passagem do onibus', 'preco da passagem', 'valor da passagem', 'reajuste da passagem', 'aumento da passagem', 'tarifa do onibus', 'tarifa de onibus', 'tarifa zero', 'passe livre', 'onibus de graca', 'onibus gratis', 'transporte publico', 'transporte coletivo', 'onibus urbano', 'passagem do metro', 'tarifa do metro', 'metro e trem', 'trem e metro', ' vlt ', ' brt ', 'integracao do onibus', 'bilhete unico'],
    arquivos: [], nota: 'Passagem: IPCA do IBGE, variação % do preço (desde_jan2020, em_12_meses, no_ano, ultimo_mes), no Brasil e só nas regiões metropolitanas e capitais pesquisadas pelo IBGE. Não é o valor da passagem em reais: se perguntarem o preço em R$, diga que o site mostra quanto subiu e que o valor está na prefeitura ou na empresa de ônibus. Compare com a "Inflação geral (IPCA)" do mesmo lugar. Meses com alta de 3% ou mais costumam ser reajustes, mas o IBGE não informa a data do reajuste. Tarifa zero: mapeamento colaborativo e público (pesquisador Daniel Santini), não é lista oficial; outros levantamentos (como o da NTU) contam números diferentes e algumas cidades voltaram a cobrar, então sugira confirmar com a prefeitura. Seja neutro: não diga se tarifa zero é boa ou ruim e não opine sobre propostas do governo ou do Congresso; se perguntarem, diga que o site mostra os dados.' },
  { nome: 'Brasil no mundo', pagina: '/sociedade/brasil-no-mundo/', palavras: ['brasil no mundo', 'outros paises', 'outro pais', 'paises', 'mundo', 'mundial', 'banco mundial', ' pib ', 'pib per capita', 'pib por pessoa', 'expectativa de vida', 'mortalidade infantil', 'filhos por mulher', 'fecundidade', 'natalidade', 'emissoes', ' co2 ', 'carbono', 'renovave', 'area de floresta', 'cobertura florestal', 'america latina', ' eua ', 'estados unidos', 'argentina', 'chile', 'uruguai', 'paraguai', 'bolivia', 'colombia', 'venezuela', 'mexico', 'canada', 'portugal', 'espanha', 'franca', 'alemanha', 'italia', 'inglaterra', 'reino unido', 'japao', 'china', ' india ', 'russia', 'coreia', 'africa do sul', 'angola', 'mocambique', 'australia'],
    arquivos: [], nota: 'Banco Mundial (World Development Indicators). Cada valor vem como [ano, valor] porque os países publicam em anos diferentes: diga sempre o ano e avise quando os anos comparados forem diferentes. PIB em dólares do ano (câmbio médio); PIB por pessoa em PPC (dólar internacional, corrige a diferença de preços entre países; é média, não é renda de cada pessoa); desemprego = estimativa da OIT (pode diferir da PNAD do IBGE); Mundo e América Latina e Caribe = valores calculados pelo Banco Mundial. Compare só com números ("2 vezes o Brasil", "3 pontos percentuais a mais"), sem dizer se é melhor ou pior. NÃO classifique países (democracia, ditadura, regime, aliado, bloco), NÃO faça resumo geopolítico nem opine sobre governos, mesmo se pedirem: diga que o site compara números. NÃO faça ranking nem diga posição do Brasil ou de outro país: o site mostra os países em ordem alfabética e a lista completa está na página (planilha) e em https://data.worldbank.org. Se o país perguntado não estiver nos DADOS, diga que o chat não achou esse país e indique a página.' },
  { nome: 'Progresso social (IPS)', pagina: '/sociedade/progresso-social/', palavras: ['progresso social', ' ips ', 'indice de progresso', 'qualidade de vida', 'bem-estar da cidade', 'bem estar da cidade', ' idh ', 'desenvolvimento humano', 'melhor cidade para morar', 'pior cidade', 'ranking de cidades', 'ranking das cidades'],
    arquivos: [], nota: 'IPS Brasil (Imazon e parceiros), edição "edicao": notas de 0 a 100 (maior = melhor) do Índice de Progresso Social; ips = nota geral; dimensoes e componentes = notas por área (os indicadores de cada componente estão na página). Estado e Brasil = média SIMPLES das notas dos municípios (não é a nota oficial do estado no relatório do IPS). O IPS mede resultados sociais e ambientais, sem renda nem PIB; NÃO é o IDH (o site não tem IDH; se perguntarem do IDH, diga isso e explique a diferença em uma frase). As edições 2024, 2025 e 2026 não são estritamente comparáveis: não fale em "melhorou/piorou". NÃO faça ranking, não diga posição, não liste melhores ou piores cidades nem estados, mesmo se pedirem (diga que o site compara cada lugar com a média do estado e do Brasil e que a lista completa está no site do IPS: https://ipsbrasil.org.br/explore/data). Compare só com a média do estado/Brasil, em pontos, sem juízo de valor sobre o lugar ou os governantes.' },
  { nome: 'Renda e desigualdade', pagina: '/sociedade/renda-e-desigualdade/', palavras: ['desigualdade', 'desigual', 'gini', 'renda per capita', 'renda por pessoa', 'renda media', 'renda domiciliar', 'renda da populacao', 'renda das familias', 'pobreza', 'mais pobres', 'mais ricos', 'concentracao de renda', '1/4 de salario', 'um quarto do salario', 'quanto ganha', 'ganham em media', ' pib ', 'pib per capita', 'pib por pessoa', 'pib da cidade', 'pib do municipio', 'produto interno', 'economia da cidade', 'economia do municipio', 'economia do estado', 'setores da economia', 'setor da economia', 'peso da agropecuaria', 'peso da industria', 'valor adicionado', 'riqueza produzida'],
    arquivos: [], nota: 'IBGE. Censo 2022 (julho/2022, resultados preliminares da amostra; salário mínimo R$ 1.212): rdpc = renda média por pessoa por mês (todas as fontes da casa ÷ moradores), mediana = metade dos moradores tem até esse valor, quarto = % dos moradores com até 1/4 de salário mínimo por pessoa (R$ 303), incluindo quem mora em casa sem renda; cor = renda média por pessoa por cor ou raça; renda por pessoa, mediana e quarto EXISTEM por município (bloco "(município)" nos DADOS); só o gini do Censo é que existe apenas para Brasil e estados (o IBGE NÃO publicou Gini por município: diga isso só se pedirem o gini da cidade). Se o bloco da cidade não vier nos DADOS, diga que o chat não conseguiu carregar o número agora e indique a página, sem inventar motivo. PNAD Contínua anual (só Brasil e estados): gini, rdpc em reais do último ano (corrigido pela inflação) e razao = quantas vezes a renda média dos 10% com mais renda é a dos 40% com menos; serie = [ano, gini, rdpc, razao] desde 2012 (2020-2021 por telefone, compare com cuidado). Censo e PNAD medem de jeitos diferentes: NÃO misture nem compare valores de uma com a outra. Renda não é custo de vida. Compare só com o estado e o Brasil, em % (renda), pontos (quarto) ou no índice (gini). NÃO faça ranking, não diga posição, não liste cidades ou estados mais ricos ou mais pobres, mesmo se pedirem (diga que o site compara cada lugar com o estado e o Brasil e que a planilha completa está na página). Não julgue governos nem atribua causas; só os números. ECONOMIA DA CIDADE (bloco "pib" nos DADOS; IBGE, PIB dos Municípios, tabela 5938, em reais): pc = PIB per capita POR ANO do ano "ano" (PIB ÷ moradores; 2022 e 2023 com a população do Censo 2022, como o IBGE); pib = PIB total em MIL reais; setores = % de cada setor no valor adicionado no ano "ano_setores" (agro = agropecuária, industria, servicos = serviços privados, adm = administração pública: escolas, saúde, segurança e previdência públicas). Para 2022 e 2023 o IBGE só publicou o PIB total (mudou o ano-base das contas): diga o ano de cada número. SEMPRE avise, com estas palavras ou parecidas, que o PIB per capita mede o que é produzido na cidade, não o que os moradores ganham (ex.: as usinas do rio Madeira contam no PIB de Porto Velho). Pode mostrar ao lado da renda por pessoa do Censo, mas NÃO divida, multiplique nem compare um com o outro (são medidas, anos e períodos diferentes). Compare o PIB per capita só com o estado e o Brasil, em %; setores da maior para a menor participação. PIB de cidades e estados brasileiros é este bloco (reais); PIB de países é o Brasil no mundo (dólares).' },
  // assistência social: as unidades da cidade (suas/m/<código>.json) entram por montarContexto
  { nome: 'Assistência social (CRAS, CREAS, Centro POP)', pagina: '/sociedade/assistencia-social/', palavras: [' cras', 'creas', 'centro pop', 'centro-pop', 'assistencia social', 'assistente social', 'situacao de rua', 'morador de rua', 'moradores de rua', 'populacao de rua', 'beneficio eventual', 'auxilio funeral', 'auxilio-funeral', 'auxilio natalidade', 'auxilio-natalidade', 'medida socioeducativa', 'liberdade assistida', 'violacao de direitos', 'onde faco o cadastro unico', 'onde fazer o cadastro unico', 'onde faz o cadunico', 'onde fazer o cadunico'],
    arquivos: ['suas/resumo.json'], nota: 'MDS, Censo SUAS "ano" (endereços do CadSUAS): unidades que responderam ao Censo. CRAS = porta de entrada da assistência social (Cadastro Único, benefícios eventuais da prefeitura como auxílio-funeral, auxílio-natalidade e cesta básica, grupos de convivência; é só chegar, de preferência no do bairro, com documento com foto e CPF de todos da casa). CREAS = famílias e pessoas com direitos violados (violência, abandono, trabalho infantil, situação de rua) e adolescentes em medida socioeducativa; pode ir direto ou ser encaminhado. Centro POP = pessoas em situação de rua (banho, guardar pertences, documentos, endereço de referência); só em cidades maiores. por_100mil = unidades por 100 mil moradores (Censo 2022). Referência por porte (Resolução CIT 4/2005, NOB-SUAS): pelo menos 1 CRAS até 50 mil moradores, 2 até 100 mil, 4 até 900 mil, 8 acima; CREAS (Resolução CIT 9/2011): 1 nas cidades com mais de 20 mil moradores e 1 a cada 200 mil nas de mais de 100 mil; cras_no_minimo_pct = % das cidades com o mínimo de CRAS; creas_acima_20mil_pct = % das cidades com mais de 20 mil moradores que têm CREAS. Diga "abaixo/dentro da referência", lembrando que é parâmetro de planejamento, não obrigação nem teto, e não culpe prefeitos. "beneficios", "cadunico", "refeicao", "banho" = o que a própria unidade disse oferecer no Censo; regras dos benefícios são locais: sugira confirmar por telefone. Telefones úteis: Disque Social 121 (Cadastro Único e Bolsa Família), Disque 100 (violação de direitos), Ligue 180 (violência contra a mulher), 190 em emergência. Se a cidade não tem CREAS, quem atende é o CREAS regional ou a equipe da prefeitura (pergunte no CRAS). Equipe mínima (NOB-RH/SUAS, Resolução CNAS 269/2006; só nível superior e coordenação): CRAS de até 2.500 famílias = 2 técnicos de nível superior, 1 deles assistente social (o outro, de preferência, psicóloga/o); até 3.500 = 3, 2 assistentes sociais; 5.000 = 4, 2 assistentes sociais e 1 psicóloga/o; CREAS = coordenação, 1 assistente social, 1 psicóloga/o e 1 advogada/o; sempre com coordenação. equipe.minima = tem essa equipe; cras_equipe_pct e creas_equipe_pct = % das unidades com a equipe mínima; equipe_minima da cidade = [com a mínima, total]. A equipe de nível médio não entra. capacidade_cras = famílias que os CRAS dizem poder referenciar (2.500, 3.500 ou 5.000 cada); se comparar com o Bolsa Família, diga que o CRAS atende todas as famílias do território, então é só uma ideia de escala. Não culpe prefeitos nem trabalhadores; diga só abaixo/dentro da norma.' },
  { nome: 'Cultura e lazer', pagina: '/sociedade/cultura-e-lazer/', palavras: ['cinema', 'cinemas', 'sala de cinema', 'museu', 'museus', 'teatro', 'teatros', 'biblioteca', 'bibliotecas', 'centro cultural', 'cultura', 'lazer', 'estadio', 'ginasio', 'galeria de arte', 'livraria', 'o que fazer na cidade', 'programa cultural'],
    arquivos: ['cultura/resumo.json'], nota: 'Cinemas: salas em funcionamento registradas na ANCINE (sem itinerantes), atualizadas; complexos = endereços (um shopping com várias salas conta 1); salas_por_100mil e pop_com_cinema_pct (% dos moradores que vivem numa cidade com cinema) com o Censo 2022. Museu, teatro, biblioteca pública, centro cultural, estádio/ginásio, centro de artesanato, livraria, galeria de arte e clube: o que a PREFEITURA declarou existir no município na MUNIC 2021 do IBGE (sim ou não, sem quantidade, público ou particular; tem = lista do que existe; null = não respondeu); equipamentos_pct = % dos municípios que têm. Não dê endereço, horário nem programação (o site não tem); diga que algo pode ter aberto ou fechado depois de 2021. O gasto da prefeitura com cultura está na página Dinheiro público.' },
  { nome: 'Energia solar', pagina: '/meio-ambiente/energia-solar/', palavras: ['solar', 'painel solar', 'paineis solares', 'placa solar', 'placas solares', 'fotovoltaic', 'geracao distribuida', 'energia propria', 'microgeracao', 'minigeracao', 'fazenda solar'],
    arquivos: ['solar/resumo.json'], nota: 'ANEEL, micro e minigeração distribuída, só fonte solar: sistemas registrados nas distribuidoras (painéis em telhados, terrenos e fazendas solares; usinas grandes ficam de fora). sistemas = quantidade; mw = potência instalada (municípios: kw); ucs = contas de luz que recebem os créditos; por_mil = sistemas por mil moradores (Censo 2022); classes = [sistemas, MW] por tipo (residencial = casas; outros = poder público e demais); por_ano = [ano, novos sistemas, MW] pelo ano de registro; ultimos12 = novos nos 12 meses. Não diga se vale a pena instalar nem dê preço; sugira pedir mais de um orçamento.' },
  { nome: 'Ruas e calçadas', pagina: '/meio-ambiente/ruas-e-calcadas/', palavras: ['arboriza', 'arvore', 'arvores', 'sombra na rua', 'calcada', 'calcadas', 'rampa', 'cadeirante', 'acessibilidade', 'iluminacao publica', 'iluminacao da rua', 'poste de luz', 'asfalto', 'pavimenta', 'rua de terra', 'ruas de terra', 'bueiro', 'boca de lobo', 'ciclovia', 'ciclofaixa', 'ponto de onibus', 'entorno'],
    arquivos: ['entorno/resumo.json'], nota: 'Censo 2022 (IBGE), Pesquisa Urbanística do Entorno: % de MORADORES das áreas urbanas que vivem em ruas com cada item (não % de ruas); áreas rurais ficam de fora. arvores_1 = ruas com pelo menos uma árvore (o IBGE chama de via arborizada); arvores_0, arvores_1_2, arvores_3_4, arvores_5 = faixas de árvores no trecho da rua; sem_obstaculo = calçada sem obstáculo; bicicleta = via sinalizada para bicicleta; onibus = ponto de ônibus ou van na rua. Não diga se é bom ou ruim. Pedidos de poda, plantio, iluminação ou calçada vão para a prefeitura.' },
  { nome: 'Pessoas com deficiência', pagina: '/sociedade/pessoas-com-deficiencia/', palavras: ['deficiencia', 'deficiente', 'pcd', 'cadeirante', 'cego', 'surdo', 'acessibilidade', 'mobilidade reduzida', 'dificuldade para enxergar', 'dificuldade para andar', 'autismo', 'autista', 'autistas', 'espectro autista', ' tea '],
    arquivos: ['pcd/resumo.json'], nota: 'Censo 2022 (pessoas de 2 anos ou mais; pct = % com deficiência; tipos em número de pessoas, uma pode ter mais de um). Use "pessoas com deficiência", nunca "deficientes" ou "portadores". A deficiência é bem mais comum entre idosos. Campos tea_* = pessoas com diagnóstico de autismo declarado (tema à parte da deficiência; mede diagnóstico, não quantas pessoas são autistas). Para município, use o bloco do município quando vier.' },
  { nome: 'Dinheiro público', pagina: '/sociedade/dinheiro-publico/', palavras: ['dinheiro publico', 'gasto publico', 'gastos publicos', 'gastou', 'gasta com', 'orcamento', 'investimento publico', 'investimentos', 'prefeitura gasta', 'governo gasta', 'onde vai o dinheiro', 'imposto vai', 'despesa', 'siconfi', 'contas publicas'],
    arquivos: ['gastos/resumo.json'], nota: 'Despesas liquidadas do ano (DCA, SICONFI), em R$, por função: códigos em "funcoes". Estados em "estados", capitais em "capitais"; outras prefeituras estão na página. Não julgue se o gasto é bom ou ruim; os mínimos legais de saúde e educação são sobre a receita de impostos, não dá para conferir com estes números.' },
  { nome: 'Portos e rios', pagina: '/transporte/portos-e-rios/', palavras: [' portos', ' porto de ', ' porto do ', ' porto da ', ' porto organizado', 'terminal portuario', 'hidrovia', 'hidrovias', 'transporte fluvial', 'transporte pelos rios', 'navegacao', 'balsa', 'balsas', 'barcaca', 'barcacas', 'antaq', 'cabotagem', 'carga pelo rio', 'escoamento', 'rio madeira'],
    arquivos: [], nota: 'ANTAQ, Estatístico Aquaviário: carga (toneladas) embarcada ou desembarcada nos portos e terminais, últimos 12 meses completos; interior = pelos rios; o mesmo transporte conta no porto de saída e no de chegada. Não há dado de passageiros. A navegação depende do nível dos rios (página /meio-ambiente/rios/), mas não atribua causas a uma variação.' },
  { nome: 'Leitos de hospital', pagina: '/saude/leitos/', palavras: ['leito', 'leitos', ' uti ', 'terapia intensiva', 'internacao', 'internar', 'vaga em hospital', 'vagas em hospital', 'hospitais'],
    arquivos: [], nota: 'CNES (cadastro de hospitais do Ministério da Saúde): leitos que EXISTEM no cadastro, não ocupados ou livres agora; não diga se há vaga. leitos = internação (gerais), uti à parte; *_sus = disponíveis para o SUS; por_mil = leitos por mil moradores; uti_por_10mil = UTI por 10 mil moradores (Censo 2022); sus_por_mil = leitos do SUS por mil; por_tipo = leitos por quem administra (Público, Privado, Filantrópico); municipios = quantos municípios do estado têm leito e UTI; ultimos_meses compara com 12 meses antes. Régua de comparação (quando perguntarem se é muito ou pouco, ou se o lugar tem o que deveria): o Ministério da Saúde usava 2,5 a 3 leitos de internação por mil moradores (Portaria 1.101/2002, revogada); a regra atual (Parâmetros SUS) calcula a necessidade pelas internações esperadas, então diga que é referência, não meta oficial; a OMS costuma ser citada com 3 a 5 por mil. Para UTI, a mesma portaria previa 1 a 3 leitos por 10 mil moradores (4% a 10% dos leitos), régua ainda usada pela AMIB: compare uti_por_10mil com ela. Aplique as mesmas réguas só ao SUS (sus_por_mil e uti_sus_por_10mil), que é o que atende quem não tem plano de saúde; avise que a conta usa toda a população. Compare por_mil com a régua em uma frase (abaixo, dentro ou acima), sem culpar governos nem apontar causas. Para saber onde ir agora, indique a página Unidades de saúde.' },
  { nome: 'Pessoas LGBTQIA+', pagina: '/sociedade/lgbtqia/', palavras: ['lgbt', 'lgbtqia', 'gay', 'gays', 'lesbica', 'bissexua', 'trans ', 'transexua', 'travesti', 'homofobia', 'transfobia', 'lgbtfobia', 'orientacao sexual', 'identidade de genero', 'nao binari'],
    arquivos: ['lgbt/resumo.json'], nota: 'denuncias_12m = denúncias ao Disque 100 do grupo violência contra população LGBTQIA+ (não são casos confirmados; há muita subnotificação); só por estado. PNS 2019 (IBGE): 2,9 milhões de adultos (1,8%) se declararam homossexuais ou bissexuais (1,2% homossexual, 0,7% bissexual, 0,1% outra), 1,1% não sabe e 2,3% não quis responder; o IBGE diz que deve estar abaixo da realidade. O Censo 2022 não perguntou; nenhuma pesquisa oficial nacional contou pessoas trans. Ajuda: Disque 100 (gratuito, 24h, WhatsApp (61) 99611-0100); perigo imediato 190; nome social é direito no SUS. Use linguagem respeitosa; não opine.' },
  { nome: 'Escolas', pagina: '/educacao/escolas/', palavras: ['escola', 'escolas', 'ideb', 'educacao', 'aluno', 'alunos', 'matricula', 'creche', 'ensino medio', 'ensino fundamental', 'censo escolar', 'saeb', 'professor'],
    arquivos: [], nota: 'Inep. Censo Escolar: escolas em funcionamento por rede (federal, estadual, municipal, privada), rurais, matrículas por etapa (total, infantil, fundamental, medio, eja, profissional, especial, integral), estrutura_publicas = % das escolas públicas com cada item (internet, internet_alunos, biblioteca, quadra, laboratórios, agua_potavel, esgoto_rede, sem_esgoto, acessibilidade, banheiro_pne, sala_aee, refeitorio). IDEB de 0 a 10 da rede pública (publica; total = todas as redes), etapas anos_iniciais (1º ao 5º), anos_finais (6º ao 9º) e ensino_medio, com a edição anterior. Não diga se é bom ou ruim; compare só com o estado/Brasil quando perguntarem.' },
  { nome: 'Segurança pública', pagina: '/sociedade/seguranca-publica/', palavras: ['homicidio', 'homicidios', 'assassinato', 'assassinatos', 'feminicidio', 'latrocinio', 'violencia', 'violento', 'violenta', 'criminalidade', 'crimes', 'crime ', 'seguranca publica', 'mortes violentas', 'estupro', 'roubo de carro', 'roubo de moto', 'roubo de veiculo', 'furto de veiculo', 'carro roubado', 'moto roubada', 'desaparecid', 'sinesp', 'mortes no transito', 'morte no transito'],
    arquivos: [], nota: 'Sinesp VDE (Ministério da Justiça): casos REGISTRADOS pelas polícias dos estados e lançados por cada estado; não inclui PF e PRF (por isso mortes no trânsito não incluem rodovias federais; para rodovias federais indique a página Rodovias). ultimos12 = 12 meses de "de" a "ate"; anteriores12 = os 12 meses antes; anual = anos completos; taxa = por 100 mil moradores (Censo 2022). Homicídio, feminicídio, latrocínio, lesão seguida de morte, tentativa de homicídio e trânsito contam vítimas; roubo e furto de veículo contam ocorrências; desaparecidos/localizados contam pessoas. Estupro é muito subnotificado. Números descritivos: não diga se o lugar é perigoso ou seguro, nem causas, nem compare com juízo de valor; diferenças podem vir da forma de registrar de cada estado. Em perigo: 190; violência contra a mulher: Ligue 180.' },
  { nome: 'Pessoas privadas de liberdade', pagina: '/sociedade/prisoes/', palavras: ['prisao', 'prisoes', 'presidio', 'presos', 'preso ', 'cadeia', 'penitenciaria', 'sistema prisional', 'carcerario', 'carceraria', 'encarcerad', 'superlotacao', 'provisorios', 'sisdepen', 'privadas de liberdade', 'privados de liberdade', 'mortes nas prisoes', 'trafico de drogas', 'remicao'],
    arquivos: ['prisoes/resumo.json'], nota: 'Números descritivos do SISDEPEN (semestral): não diga se é muito ou pouco, nem causas. Presos por vaga acima de 1 = mais pessoas que vagas. Provisórios = sem condenação. Prisão domiciliar é contada à parte. perfil (só do semestre mais recente): idade, raca e instrucao contam só quem tem a informação preenchida (calcule % sobre a soma da lista); crimes e grupos_crime são incidências (uma pessoa pode ter mais de uma) e incluem provisórios; trabalho e estudo em número de pessoas (% sobre presos); obitos do semestre por causa e obitos_por_mil. Use linguagem respeitosa (pessoas presas/privadas de liberdade).' },
  { nome: 'Custo de vida', pagina: '/custo-de-vida/', palavras: ['custo de vida', 'custo da vida', 'vida mais cara', 'vida ficou cara', 'vida ficou mais cara', 'vida esta mais cara', 'vida ta mais cara', 'ficou mais caro', 'tudo subiu', 'esta tudo caro', 'ta tudo caro', 'salario minimo', 'poder de compra', 'carestia', 'quanto subiu'],
    arquivos: ['custo_vida/resumo.json'], nota: 'Cada item tem a própria variação em 12 meses; o site não soma os itens num índice. A inflação de estados sem IPCA próprio é a da região mais próxima (diga qual). A página tem uma calculadora com o consumo da pessoa.' },
  // moradia: o estado e a cidade entram por montarContexto (sem as séries mensais)
  { nome: 'Moradia', pagina: '/moradia/', palavras: ['imovel', 'imoveis', 'moradia', 'casa propria', 'apartamento', 'financiamento imobiliario', 'financiar casa', 'credito imobiliario', 'minha casa', 'aluguel', 'casas vazias', 'casa vazia', 'imoveis vazios', 'domicilios vagos', 'especulacao imobiliaria', 'mercado imobiliario', 'custo de construcao', 'construir casa', 'metro quadrado', 'sinapi', 'reajuste do aluguel', 'reajuste de aluguel', 'igp-m', 'igpm', 'indice do aluguel'],
    arquivos: [], nota: 'Valor típico = mediana do valor de compra dos imóveis financiados (não é preço de anúncio). O site não tem o valor dos aluguéis, só o reajuste (IGP-M/IPCA acumulado em 12 meses, com calculadora na página; quando vier conta_para_o_valor_da_pergunta, dê o valor final em R$ já calculado; não peça para a pessoa fazer a conta) e quanto o aluguel subiu no IPCA de cada região (RO usa Rio Branco). Valores em reais da época. Casa vazia (vago) no Censo inclui à venda, para alugar, em reforma ou fechada: o Censo não diz o motivo, então não chame de especulação.' },
  { nome: 'Farmácia Popular', pagina: '/saude/farmacia-popular/', palavras: ['farmacia popular', 'remedio gratis', 'remedio de graca', 'medicamento gratis', 'farmacia', 'remedio'],
    arquivos: ['farmacia/resumo.json'] },
  { nome: 'Vacinação', pagina: '/saude/vacinacao/', palavras: ['vacina', 'imuniza', 'caderneta de vacin', 'cobertura vacinal', 'doses aplicadas', 'campanha de multivacin'],
    arquivos: [], nota: 'Ministério da Saúde, SI-PNI (OpenDataSUS): doses REGISTRADAS de "de" a "ate" (12 meses), contadas pelo município onde a pessoa mora. doses_12m = total; por100 = doses por 100 moradores (Censo 2022); uma pessoa toma várias doses, então NÃO é % de vacinados nem cobertura vacinal (a cobertura oficial está nos painéis do Ministério: https://www.gov.br/saude/pt-br/vacinacao/paineis-de-vacinacao). por_vacina = doses por grupo de doença (penta, hexa, DTP, dT e dTpa juntas em Difteria, tétano e coqueluche; soros e imunoglobulinas em Outras vacinas); por_idade = doses por faixa de idade; ultimos_meses = doses por mês (campanhas aumentam alguns meses). Não diga se o lugar vacina bem ou mal nem compare com juízo de valor. Não diga qual vacina a pessoa deve tomar nem se pode tomar: as vacinas do Calendário Nacional são de graça nos postos do SUS (página /saude/postos-de-saude/), a equipe do posto orienta, e as vacinas registradas da pessoa aparecem no Meu SUS Digital.' },
  { nome: 'Absorventes grátis (Dignidade Menstrual)', pagina: '/saude/farmacia-popular/', palavras: ['absorvente', 'menstrua', 'dignidade menstrual', 'pobreza menstrual'],
    arquivos: [], nota: 'Regras conferidas em 12/12/2026 (Nota Técnica Conjunta 403/2025 do Ministério da Saúde): 40 absorventes a cada 56 dias, de graça, nas farmácias do Farmácia Popular. Direito: 10 a 49 anos, no CadÚnico e em pelo menos uma situação: renda familiar até R$ 218 por pessoa; estudante de escola pública com renda até meio salário mínimo por pessoa; situação de rua ou vulnerabilidade extrema; privada de liberdade; adolescente em medida socioeducativa. Vale para mulheres cis, homens trans, pessoas transmasculinas, não binárias e intersexo. Autorização no Meu SUS Digital ou no posto de saúde (UBS); levar autorização, documento com foto e CPF; menores de 16 anos podem retirar sem responsável. O site não tem números de retiradas por estado.' },
  { nome: 'Impostos', pagina: '/impostos/', palavras: ['imposto', 'icms', 'tributo', 'quanto pago de'],
    arquivos: [], nota: 'A página Impostos é uma calculadora: mostra quanto do preço da gasolina, do diesel, do gás de cozinha e da conta de luz é imposto. Os valores não vêm nos DADOS do chat: indique a página.' },
  { nome: 'Reforma tributária', pagina: '/impostos/', palavras: ['reforma tributaria', ' cbs ', ' ibs ', 'imposto seletivo', 'imposto do pecado', 'cashback', ' iva ', 'pis/cofins', ' cofins', 'novos impostos', 'novo imposto'],
    arquivos: [], nota: 'Regras conferidas em 12/12/2026 (LC 214/2025; resolução do Senado de 09/12/2026). CBS (federal) substitui PIS e Cofins em 2027; IBS (estados e municípios) substitui ICMS e ISS: 0,1% de teste em 2027-2028, depois ICMS/ISS caem para 90%, 80%, 70% e 60% das alíquotas atuais de 2029 a 2032 e acabam em 2033. 2026 foi ano de teste (CBS 0,9% e IBS 0,1% na nota, descontados do PIS/Cofins). Alíquota de referência da CBS 2027 = 10,5%; cobrada 10,4% (menos 0,1 ponto que compensa o IBS). Faixas sobre a padrão: redução de 30% (18 profissões regulamentadas, ex. advogados, engenheiros, contadores, arquitetos) = CBS 7,28%; redução de 60% (educação, saúde, medicamentos, dispositivos médicos, higiene pessoal, insumos agrícolas, produções culturais nacionais, alimentos fora da cesta) = 4,16%; zero (cesta básica nacional, hortaliças, frutas, ovos, ~400 remédios para tratamentos graves). Combustíveis, bares e restaurantes e outros setores têm regimes próprios: não dê alíquota para eles. Cashback: famílias no CadÚnico com renda até meio salário mínimo por pessoa, CPF regular, morando no Brasil, sem inscrição: 100% da CBS em luz, água, esgoto, gás encanado, telefone (desconto na conta) e botijão até 13 kg; 20% da CBS nas demais compras com CPF na nota; IBS (pelo menos 20%) a partir de 2029. Imposto Seletivo a partir de fevereiro de 2027, uma vez na cadeia: cigarros, bebidas alcoólicas, bebidas açucaradas, veículos, embarcações e aeronaves, extração mineral (zero em 2027), loterias e apostas; percentuais de 2027 provisórios por medida provisória. CBS é calculada sobre o valor sem o tributo (R$ 100 em padrão = R$ 10,40 de CBS + R$ 0,10 de IBS em 2027). Não diga se a reforma é boa ou ruim nem preveja preços (depende do repasse das empresas). Calculadora simples na página Impostos; a calculadora oficial da Receita é para empresas.' },
  { nome: 'Cidades parecidas (Laboratório)', pagina: '/laboratorio/cidades/', palavras: ['cidades parecidas', 'cidade parecida', 'parecida com', 'parecidas com'],
    arquivos: ['laboratorio/cidades/resumo.json'] },
];
// os nomes de cidade com "rio" não contam como pergunta sobre rio
const CIDADES_RIO = /\brio (de janeiro|branco|grande( do (sul|norte))?|verde|claro|largo|bonito|das ostras|preto|pardo)\b/g;
const TEMAS_LISTA = TEMAS.map(t => `${t.nome} (${SITE}${t.pagina})`).join('; ');

const semAcento = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// ---------- cidades: índice das 5.570 páginas de cidade do site (/cidade/indice.json) ----------
// Cada entrada do site é [nome, UF, endereço da página, moradores]. Se o índice falhar, usa a lista
// dos arquivos de desastres (traz quase todos os municípios, com o código do IBGE).
const chaveCidade = nome => semAcento(nome).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
/** Mesmo endereço que o site gera: "São José do Rio Preto" -> "/cidade/sp/sao-jose-do-rio-preto/". */
const caminhoCidade = (uf, nome) => `/cidade/${uf.toLowerCase()}/${semAcento(nome).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}/`;

let indiceCidades = { em: 0, mapa: new Map() };
async function carregarCidades() {
  if (indiceCidades.mapa.size && Date.now() - indiceCidades.em < 24 * 3600 * 1000) return indiceCidades.mapa;
  const mapa = new Map();
  const guardar = c => {
    const chave = chaveCidade(c.nome);
    if (!mapa.has(chave)) mapa.set(chave, []);
    mapa.get(chave).push(c);
  };
  const indice = await baixar('/cidade/indice.json');
  if (Array.isArray(indice) && indice.length) {
    for (const [nome, uf, caminho, pop] of indice) guardar({ codigo: null, nome, uf, caminho, pop: pop || 0 });
    // cidades com o mesmo nome: a maior primeiro (vale quando a pergunta não diz o estado)
    for (const lista of mapa.values()) lista.sort((a, b) => b.pop - a.pop);
  } else {
    await Promise.all(ESTADOS.map(async e => {
      const d = await baixar(`desastres/uf/${e[0]}.json`);
      for (const m of d?.municipios || []) guardar({ codigo: m.codigo, nome: m.nome, uf: e[0], caminho: caminhoCidade(e[0], m.nome) });
    }));
  }
  if (mapa.size) indiceCidades = { em: Date.now(), mapa };
  return mapa;
}

// Nomes de cidade que também são palavras comuns ("chuva na serra"): só valem com o estado junto, pela página
const NOMES_COMUNS = new Set(['serra', 'bonito', 'central', 'planalto', 'barra', 'campos', 'alegre', 'aurora', 'triunfo',
  'uniao', 'progresso', 'liberdade', 'paraiso', 'cristal', 'ouro', 'prata', 'amparo', 'castelo', 'esperanca', 'brasil',
  'estrela', 'jardim', 'lagoa', 'colina', 'cachoeira', 'ipe', 'carmo', 'luz', 'agua boa', 'boa vista do sul', 'bom sucesso', 'nova era',
  // palavras dos temas que também são cidades ("posto de saúde", "focos de queimadas", "de graça", "na campanha")
  'saude', 'queimadas', 'bandeira', 'extrema', 'vazante', 'socorro', 'floresta', 'florestal', 'passagem', 'graca', 'quadra',
  'campanha', 'estacao', 'placas', 'painel', 'datas', 'modelo', 'propria', 'oriente', 'horizonte', 'porto', 'colombia']);
// Cidades grandes cujo nome também é palavra comum ("na contagem", "da França"): só valem depois de "em" ou com o estado
const SO_COM_EM = new Set(['contagem', 'franca', 'registro', 'balsas']);

/** Cidade citada depois de "em", "de", "no", "na"... (evita confundir com palavras comuns: Serra, Bonito, Central). */
function acharCidade(pergunta, mapa, ufPreferida) {
  const p = ` ${semAcento(pergunta).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ')} `;
  let melhor = null;
  for (const [nome, lista] of mapa) {
    if (nome.length < 3 || (melhor && nome.length <= melhor.nome.length)) continue;
    if (NOMES_COMUNS.has(nome) && !lista.some(c => c.uf === ufPreferida)) continue;
    // nome de uma palavra: depois de "em", "de"... ou no começo da pergunta ("Ji-Paraná tem quantos postos?");
    // nome composto ("ji parana", "porto velho"): em qualquer lugar ("como está Ji-Paraná?")
    const antes = nome.includes(' ') ? '' : SO_COM_EM.has(nome) && !lista.some(c => c.uf === ufPreferida) ? ' em'
      : '(^| (em|de|no|na|do|da|para|pra|sobre))';
    if (!new RegExp(`${antes} ${nome} `).test(p)) continue;
    melhor = { nome, lista };
  }
  if (!melhor) return null;
  const escolhida = melhor.lista.find(c => c.uf === ufPreferida) || melhor.lista[0];
  return { ...escolhida, homonimas: melhor.lista.length > 1 ? melhor.lista.map(c => c.uf) : null };
}

/** Estado e capital citados na pergunta (ou o estado que a página mandou). */
function acharLugarSimples(pergunta, ufPagina) {
  const p = ` ${semAcento(pergunta).replace(/[^a-z0-9 ]/g, ' ')} `;
  // capitais primeiro (nome mais longo primeiro: "rio de janeiro" antes de "rio branco" não importa, mas "sao paulo" sim)
  const porCapital = [...ESTADOS].sort((a, b) => b[3].length - a[3].length)
    .find(e => p.includes(` ${semAcento(e[3])} `));
  if (porCapital) return { estado: porCapital, capital: true };
  const porNome = [...ESTADOS].sort((a, b) => b[1].length - a[1].length)
    .find(e => p.includes(` ${semAcento(e[1])} `));
  if (porNome) return { estado: porNome, capital: false };
  // sigla isolada, em maiúsculas na pergunta original ("em RO")
  const sigla = (pergunta.match(/\b([A-Z]{2})\b/g) || []).find(s => ESTADOS.some(e => e[0] === s));
  if (sigla) return { estado: ESTADOS.find(e => e[0] === sigla), capital: false };
  const pagina = ESTADOS.find(e => e[0] === ufPagina);
  return pagina ? { estado: pagina, capital: false, daPagina: true } : null;
}

/** Lugar da pergunta: capital, outra cidade, estado ou o estado escolhido no site. */
async function acharLugar(pergunta, ufPagina) {
  const simples = acharLugarSimples(pergunta, ufPagina);
  if (simples && !simples.daPagina && simples.capital) return simples;
  const ufMencionada = simples && !simples.daPagina ? simples.estado[0] : ufPagina;
  const cidade = acharCidade(pergunta, await carregarCidades(), ufMencionada);
  // estado achado só porque o nome dele está dentro do nome da cidade ("Paraná" em "Ji-Paraná"): vale a cidade
  if (cidade && simples && !simples.daPagina && simples.estado[0] !== cidade.uf &&
      ` ${chaveCidade(cidade.nome)} `.includes(` ${chaveCidade(simples.estado[1])} `)) {
    const outra = acharCidade(pergunta, indiceCidades.mapa, cidade.uf);
    if (outra) Object.assign(cidade, outra);
  }
  if (cidade) {
    const estado = ESTADOS.find(e => e[0] === cidade.uf);
    if (estado[4] === cidade.codigo || chaveCidade(estado[3]) === chaveCidade(cidade.nome)) return { estado, capital: true };
    // o índice do site não traz o código do IBGE: ele vem no dados.json da cidade
    if (!cidade.codigo) {
      const perfil = await baixar(`${cidade.caminho}dados.json`);
      if (perfil?.codigo) cidade.codigo = String(perfil.codigo);
    }
    return { estado, capital: false, cidade };
  }
  return simples;
}

// ---------- números da página da cidade (/cidade/<uf>/<cidade>/dados.json) ----------
/** Endereço da página da cidade da pergunta (cidade citada ou capital citada), ou null. */
function paginaDaCidade(lugar) {
  if (!lugar || lugar.daPagina) return null;
  if (lugar.cidade) return { nome: lugar.cidade.nome, uf: lugar.estado[0], caminho: lugar.cidade.caminho || caminhoCidade(lugar.estado[0], lugar.cidade.nome) };
  if (lugar.capital) return { nome: lugar.estado[3], uf: lugar.estado[0], caminho: caminhoCidade(lugar.estado[0], lugar.estado[3]) };
  return null;
}

// O que cada número da página da cidade mede, em poucas palavras (a nota completa do tema só entra
// quando a pergunta cita o tema; aqui evita erros como "65% das ruas" em vez de "65% dos moradores")
const NOTAS_CIDADE = {
  vacinacao: 'doses aplicadas, não é % de vacinados nem cobertura vacinal',
  ubs: 'unidades no cadastro do SUS',
  suas: 'CRAS, CREAS e Centro POP que responderam ao Censo SUAS; referência por porte é parâmetro, não obrigação',
  leitos: 'leitos cadastrados, não vagas livres agora',
  'bolsa-familia': 'totais do município; não opine se é muito ou pouco',
  gastos: 'despesas da prefeitura; não julgue se o gasto é bom ou ruim',
  combustiveis: 'preço médio dos postos pesquisados pela ANP',
  solar: 'sistemas registrados na ANEEL; não diga se vale a pena instalar',
  cinema: 'salas de cinema da ANCINE (atuais); museu, teatro etc. declarados pela prefeitura em 2021',
  saneamento: '% dos MORADORES, não das casas nem das ruas',
  secas: 'seca em relação ao normal do lugar; não é falta de água na torneira',
  desastres: 'registros da Defesa Civil no passado',
  entorno: '% dos MORADORES das áreas urbanas que vivem em ruas com cada item, não % das ruas',
  ips: 'nota de 0 a 100 (maior = melhor); não é o IDH',
  renda: 'Censo 2022, renda de todas as fontes por morador, em reais de julho de 2022; não é custo de vida',
  pib: 'PIB per capita por ano: mede o que é produzido na cidade, não o que os moradores ganham; não compare nem faça conta com a renda',
  internet: 'assinaturas de internet fixa (casas e empresas)',
  seguranca: 'casos registrados pelas polícias; não diga se a cidade é perigosa ou segura',
  pcd: 'diga "pessoas com deficiência"',
  moradia: 'vago no Censo inclui à venda, para alugar, em reforma ou fechado; não chame de especulação',
  frota: 'frota registrada no Renavam (inclui veículos parados)',
};

// "6ª maior nota entre as 52 cidades de Rondônia." sai: o chat não faz ranking de cidades
const SEM_POSICAO = /\s*(A|O|\d+[ªº]) maior [^.]* entre as \d+ cidades de [^.]*\./g;

/** Bloco de DADOS com os números da página da cidade; os temas da pergunta vêm primeiro. */
async function contextoDaCidade(lugar, temas) {
  const pag = paginaDaCidade(lugar);
  if (!pag) return null;
  const perfil = await baixar(`${pag.caminho}dados.json`);
  if (!perfil?.secoes) return null;
  const paginasDosTemas = new Set(temas.map(t => t.pagina));
  const itens = perfil.secoes.flatMap(s => s.itens.map(i => ({ ...i, secao: s.titulo })));
  const doTema = itens.filter(i => paginasDosTemas.has(i.href));
  const linha = i => {
    const detalhe = (i.detalhe || '').replace(SEM_POSICAO, '').trim().replace(/\.$/, '');
    const id = Object.keys(NOTAS_CIDADE).find(k => i.id === k || i.id?.startsWith(`${k}-`));
    return `- ${i.tema}: ${i.titulo} = ${i.valor}${detalhe ? `. ${detalhe}` : ''}${id ? ` [atenção: ${NOTAS_CIDADE[id]}]` : ''} (página do tema: ${SITE}${i.href})`;
  };
  // pergunta com tema: só os números desse tema (os arquivos do tema entram depois); sem tema: a cidade inteira
  const lista = temas.length ? doTema : itens;
  return {
    pagina: `${SITE}${perfil.caminho || pag.caminho}`,
    texto: `### Números da cidade de ${perfil.nome} (${perfil.uf}) | página da cidade: ${SITE}${perfil.caminho || pag.caminho} | arquivo: ${SITE}${perfil.caminho || pag.caminho}dados.json\n` +
      `${perfil.pop ? `${perfil.pop.toLocaleString('pt-BR')} moradores (Censo 2022). ` : ''}Números já calculados pelo site para esta cidade; o período e a base oficial de cada um estão no próprio texto.\n` +
      (lista.length ? lista.map(linha).join('\n') : `(a página da cidade não tem número de ${temas.map(t => t.nome).join(', ')}; use os outros DADOS)`) +
      (temas.length && doTema.length < itens.length ? `\n(a página da cidade tem também: ${[...new Set(itens.filter(i => !doTema.includes(i)).map(i => i.tema))].join(', ')})` : ''),
  };
}

function acharTemas(pergunta) {
  const p = ` ${semAcento(pergunta).replace(/[?!.,;:]/g, ' ').replace(CIDADES_RIO, 'cidade')} `;
  return TEMAS.filter(t => t.palavras.some(w => p.includes(w)));
}

// Outros nomes de país (sem acento, minúsculas) para achar o país na pergunta; chave = código ISO de 3 letras
const APELIDOS_PAISES = {
  USA: ['eua', 'usa', 'estados unidos da america', 'america do norte'], GBR: ['inglaterra', 'gra bretanha'],
  NLD: ['holanda'], CZE: ['republica tcheca'], KOR: ['coreia'], RUS: ['federacao russa'], MMR: ['birmania'],
  CIV: ['costa do marfim'], SWZ: ['suazilandia'], MKD: ['macedonia'], TUR: ['turquia', 'turkiye'],
};

// ---------- busca dos arquivos, com cache de 10 minutos ----------
const cache = new Map();
async function baixar(arquivo) {
  const c = cache.get(arquivo);
  // arquivo que falhou (ex.: tema novo enquanto a Vercel ainda publica) só fica 1 minuto no cache
  if (c && Date.now() - c.em < (c.dados ? 10 * 60 * 1000 : 60 * 1000)) return c.dados;
  try {
    // "arquivo.json" fica em /dados/; "/cidade/..." é um endereço do site
    const r = await fetch(arquivo.startsWith('/') ? `${SITE}${arquivo}` : `${SITE}/dados/${arquivo}`, { signal: AbortSignal.timeout(10000) });
    const dados = r.ok ? await r.json() : null;
    cache.set(arquivo, { dados, em: Date.now() });
    if (cache.size > 200) cache.clear();
    return dados;
  } catch (e) {
    console.error('DADO FÁCIL: falha ao baixar', arquivo, e.message);
    return null;
  }
}

// ---------- recorte: só o que interessa ao lugar da pergunta ----------
const pareceLugar = k => /^[A-Z]{2}$/.test(k) || /^\d{2}$|^\d{4}$|^\d{7}$/.test(k) || /^SB[A-Z]{2}$/.test(k);

function recortar(obj, marcas, nivel = 0) {
  if (obj === null || typeof obj !== 'object') return obj;
  if (nivel > 6) return undefined;
  if (Array.isArray(obj)) {
    if (obj.length && obj.every(x => x && typeof x === 'object' && !Array.isArray(x))) {
      // lista de lugares: fica com Brasil + o lugar da pergunta
      const doLugar = obj.filter(x => Object.values(x).some(v => typeof v === 'string' && marcas.has(v)));
      const lista = doLugar.length ? doLugar : obj.slice(0, 6);
      return lista.map(x => recortar(x, marcas, nivel + 1));
    }
    // série (lista de números ou de pares): os 12 pontos mais recentes bastam
    return obj.slice(-12).map(x => recortar(x, marcas, nivel + 1));
  }
  const saida = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'amostra') continue;
    if (pareceLugar(k) && !marcas.has(k)) continue;
    const r = recortar(v, marcas, nivel + 1);
    if (r !== undefined) saida[k] = r;
  }
  return saida;
}

async function montarContexto(temas, lugar, contextoPergunta = '') {
  const marcas = new Set(['BR', 'Brasil', 'SIN', 'brasil']);
  if (lugar) {
    const [sigla, nome, codUf, capital, codCap, icao] = lugar.estado;
    [sigla, nome, codUf, capital, codCap, icao].forEach(m => marcas.add(m));
  }
  const partes = [];
  // o Lab dos estados vai primeiro: os outros temas são grandes e o fim do contexto é cortado
  const LAB = '/laboratorio/o-que-anda-junto/';
  temas = [...temas].sort((a, b) => (b.pagina === LAB) - (a.pagina === LAB));
  for (const tema of temas) {
    for (const arquivo of tema.arquivos) {
      const dados = await baixar(arquivo);
      if (!dados) continue;
      partes.push(`### ${tema.nome} | página: ${SITE}${tema.pagina} | arquivo: ${arquivo}\n${JSON.stringify(recortar(dados, marcas))}`);
    }
    if (tema.nota) partes.push(`### ${tema.nome} | página: ${SITE}${tema.pagina}\n${tema.nota}`);
    if (tema.pagina === '/comparar/') {
      const c = await baixar('comparar/estados.json');
      if (c?.indicadores) {
        const rankings = c.indicadores.map(i => ({ tema: i.tema, indicador: i.rotulo, unidade: i.unidade, referencia: i.referencia, nota: i.nota,
          ordem_do_ranking: `1º = ${i.posicao}`, ranking: i.ranking.map((uf, n) => `${n + 1}º ${uf} ${i.valores[uf]}`).join('; ') }));
        partes.push(`### Comparação entre estados | página: ${SITE}${tema.pagina} | 1º lugar não é melhor nem pior, só a ordem descrita\n${JSON.stringify(rankings)}`);
      }
    }
    if (tema.pagina === '/laboratorio/o-que-anda-junto/') {
      const lab = await baixar('laboratorio/estados.json');
      if (lab?.pares) {
        const uf = lugar?.estado[0];
        partes.push(`### O que anda junto (Laboratório) | página: ${SITE}${tema.pagina} | Spearman entre estados, relação clara = q < 0,10 após Benjamini-Hochberg\n` +
          JSON.stringify({ pares_testados: lab.pares.length, pares: lab.pares.map(x => `${x.a} × ${x.b}: rho ${x.rho}, ${x.clara ? 'relação clara' : 'pode ser acaso'}`),
            estados_parecidos_pagina: `${SITE}/laboratorio/estados-parecidos/`,
            estados_parecidos: uf ? { [uf]: lab.parecidos?.[uf] } : 'pergunte o estado' }));
      }
    }
    if (tema.pagina === '/moradia/') {
      const [mor, dom] = await Promise.all([baixar('moradia/resumo.json'), baixar('moradia/domicilios/resumo.json')]);
      const uf = lugar?.estado[0];
      const semSerie = b => b && Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([c]) => c !== 'serie')) : v]));
      const casas = l => l && { domicilios_2010: l[0], vagos_2010: l[2], uso_ocasional_2010: l[3], com_morador_2010: l[1],
        domicilios_2022: l[4], vagos_2022: l[6], uso_ocasional_2022: l[7], com_morador_2022: l[5],
        pct_vagos_2010: l[0] ? +(100 * l[2] / l[0]).toFixed(1) : null, pct_vagos_2022: l[4] ? +(100 * l[6] / l[4]).toFixed(1) : null };
      const eco = await baixar('economia/dolar_inflacao.json');
      const acum = serie => { const u = (serie || []).slice(-12); return u.length === 12 ? { de: u[0][0], ate: u[11][0], pct: +((u.reduce((f, [, v]) => f * (1 + v / 100), 1) - 1) * 100).toFixed(2), multiplicar_aluguel_por: +u.reduce((f, [, v]) => f * (1 + v / 100), 1).toFixed(6) } : null; };
      const aluguel = eco?.aluguel && { reajuste_igpm_12m: acum(eco.aluguel.igpm), reajuste_ipca_12m: acum(eco.aluguel.ipca), aluguel_residencial_ipca_12m_por_regiao: eco.aluguel.regioes };
      // valor citado na pergunta ("aluguel de 1200", "R$ 1.500,00"): a conta já vai pronta
      // "em 2026", "desde 2020", "ano 2025", "nov/2026" são anos, não valor
      const valor = [...contextoPergunta.matchAll(/(\b(?:em|ano|anos|desde|ate|até)\s+|\/)?(r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d{3,6}(?:,\d{1,2})?)/gi)]
        .map(([, antes, rs, t]) => ({ v: +t.replace(/\./g, '').replace(',', '.'), ano: !!antes && !rs && /^(19|20)\d\d$/.test(t) }))
        .find(x => !x.ano && x.v >= 100 && x.v <= 100000)?.v;
      if (aluguel && valor) {
        const novo = r => r ? +(valor * r.multiplicar_aluguel_por).toFixed(2) : null;
        aluguel.conta_para_o_valor_da_pergunta = { aluguel_hoje: valor, novo_pelo_igpm: novo(aluguel.reajuste_igpm_12m), novo_pelo_ipca: novo(aluguel.reajuste_ipca_12m) };
      }
      const dados = { referencias: mor?.referencias, brasil: semSerie(mor?.brasil), casas_vazias_brasil: casas(dom?.brasil), aluguel };
      if (uf) {
        dados[uf] = semSerie(mor?.ufs?.[uf]);
        dados[`casas_vazias_${uf}`] = casas(dom?.ufs?.[uf]);
        const codigo = lugar.cidade?.codigo || (lugar.capital ? lugar.estado[4] : null);
        if (codigo) {
          const doUf = await baixar(`moradia/domicilios/uf/${uf}.json`);
          const m = doUf?.municipios?.find(x => String(x[0]).slice(0, 6) === String(codigo).slice(0, 6));
          if (m) dados[`casas_vazias_${m[1]}`] = casas(m.slice(2));
        }
      }
      partes.push(`### Moradia | página: ${SITE}${tema.pagina} | valores em R$; imoveis = financiados em 12 meses; construcao = custo do m² (SINAPI); casas vazias = Censo\n${JSON.stringify(dados)}`);
    }
    if (tema.pagina === '/educacao/escolas/') {
      const resumo = await baixar('educacao/resumo.json');
      if (resumo) {
        const uf = lugar?.estado[0];
        const dados = { censo_escolar: resumo.ano_censo, ideb_edicao: resumo.ano_ideb, brasil: resumo.brasil };
        if (uf && resumo.ufs?.[uf]) {
          dados[uf] = resumo.ufs[uf];
          const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
          const doUf = await baixar(`educacao/uf/${uf}.json`);
          const m = doUf?.municipios?.find(x => String(x.codigo).slice(0, 6) === codigo.slice(0, 6));
          if (m) dados[m.nome] = m;
        }
        partes.push(`### Escolas | página: ${SITE}${tema.pagina}\n${JSON.stringify(dados)}`);
      }
    }
    if (tema.pagina === '/saude/leitos/') {
      const resumo = await baixar('leitos/resumo.json');
      if (resumo) {
        const uf = lugar?.estado[0];
        const semSerie = b => b && (({ serie, ...r }) => ({ ...r, ultimos_meses: serie?.slice(-13).filter((_, i, a) => i === 0 || i === a.length - 1).map(([mes, leitos, leitos_sus, uti, uti_sus]) => ({ mes, leitos, leitos_sus, uti, uti_sus })) }))(b);
        const dados = { cadastro_de: resumo.ref, brasil: semSerie(resumo.brasil) };
        if (uf && resumo.ufs?.[uf]) {
          dados[uf] = semSerie(resumo.ufs[uf]);
          const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
          const doUf = await baixar(`leitos/uf/${uf}.json`);
          const m = doUf?.municipios?.find(x => String(x.codigo).slice(0, 6) === codigo.slice(0, 6));
          if (m) dados[m.nome] = { ...m, hospitais: m.hospitais.slice(0, 8).map(([nome, leitos, leitos_sus, uti, uti_sus, tipo]) => ({ nome, leitos, leitos_sus, uti, uti_sus, tipo })) };
          else if (lugar.cidade) dados[lugar.cidade.nome] = 'nenhum hospital com leito no cadastro';
        }
        partes.push(`### Leitos de hospital | página: ${SITE}${tema.pagina} | leitos; ultimos_meses = há 12 meses e o mais recente\n${JSON.stringify(dados)}`);
      }
    }
    if (tema.pagina === '/saude/vacinacao/') {
      const resumo = await baixar('vacinacao/resumo.json');
      if (resumo) {
        const uf = lugar?.estado[0];
        const enxuto = b => b && { doses_12m: b.doses, por100: b.por100,
          por_idade: Object.fromEntries((resumo.faixas || []).map((f, i) => [f, b.idades?.[i] ?? 0])),
          por_vacina: Object.fromEntries(b.vacinas || []),
          ...(b.serie ? { ultimos_meses: Object.fromEntries(b.serie.slice(-6)) } : {}) };
        const dados = { de: resumo.de, ate: resumo.ate, brasil: enxuto(resumo.brasil) };
        if (uf && resumo.ufs?.[uf]) {
          dados[uf] = enxuto(resumo.ufs[uf]);
          const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
          const doUf = await baixar(`vacinacao/uf/${uf}.json`);
          const m = doUf?.municipios?.find(x => String(x.codigo).slice(0, 6) === codigo.slice(0, 6));
          if (m) dados[m.nome] = enxuto(m);
        }
        partes.push(`### Vacinação | página: ${SITE}${tema.pagina} | doses aplicadas nos moradores; por100 = doses por 100 moradores (não é % de vacinados)\n${JSON.stringify(dados)}`);
      }
    }
    if (tema.pagina === '/transporte/transporte-publico/') {
      const r = await baixar('transporte-publico/resumo.json');
      if (r?.passagem) {
        const nomes = Object.fromEntries((r.passagem.itens || []).map(i => [i.chave, i.nome]));
        const enxuto = l => l && Object.fromEntries(Object.entries(l.itens || {}).map(([k, v]) =>
          [nomes[k] || k, { desde_jan2020: v.desde_2020, em_12_meses: v.m12, no_ano: v.ano, ultimo_mes: v.mes }]));
        const limpo = t => ` ${semAcento(t).replace(/[^a-z0-9]+/g, ' ').trim()} `;
        const q = limpo(contextoPergunta);
        const uf = lugar?.estado[0];
        const locais = r.passagem.locais || [];
        const br = locais.find(l => l.id === 'BR');
        const dados = { periodo: `${r.passagem.inicio} a ${r.passagem.fim} (AAAAMM)`, Brasil: enxuto(br), meses_com_alta_forte_do_onibus_Brasil: br?.altas };
        const area = uf && locais.find(l => l.uf === uf);
        if (area) {
          dados[area.nome] = enxuto(area);
          dados[`meses_com_alta_forte_do_onibus_${area.nome}`] = area.altas;
        } else if (uf) {
          dados.observacao = `o IBGE não pesquisa preços de transporte em ${uf}; áreas pesquisadas: ${locais.filter(l => l.id !== 'BR').map(l => l.nome).join(', ')}`;
        }
        locais.filter(l => l.id !== 'BR' && l !== area && q.includes(limpo(l.nome.split(' - ')[0]))).slice(0, 3)
          .forEach(l => { dados[l.nome] = enxuto(l); });
        const cid = r.tarifa_zero?.cidades || [];
        const fmt = c => ({ cidade: `${c.nome} (${c.uf})`, desde: c.inicio, o_que_e_gratuito: c.tipo });
        const tz = { total_de_cidades_no_brasil: cid.length };
        if (uf) tz[`cidades_em_${uf}`] = cid.filter(c => c.uf === uf).map(fmt);
        const citadas = cid.filter(c => c.nome.length >= 5 && q.includes(limpo(c.nome))).slice(0, 10);
        if (citadas.length) tz.citadas_na_pergunta = citadas.map(fmt);
        const codigo = lugar?.cidade?.codigo ? String(lugar.cidade.codigo) : null;
        if (codigo) {
          const m = cid.find(c => c.codigo.slice(0, 6) === codigo.slice(0, 6));
          tz.cidade_da_pessoa = m ? fmt(m) : 'a cidade escolhida não está na lista de tarifa zero';
        }
        dados.tarifa_zero = tz;
        partes.push(`### Transporte público | página: ${SITE}${tema.pagina} | IPCA: variação % do preço; tarifa zero: mapeamento colaborativo, não oficial\n${JSON.stringify(dados)}`);
      }
    }
    if (tema.pagina === '/sociedade/brasil-no-mundo/') {
      const resumo = await baixar('mundo/resumo.json');
      if (resumo) {
        const enxuto = v => v && Object.fromEntries((resumo.indicadores || []).filter(i => v[i.chave])
          .map(i => [`${i.nome} (${i.rotulo})`, v[i.chave]]));
        const dados = { atualizado_pelo_banco_mundial: resumo.atualizado, formato: '[ano, valor]',
          Brasil: enxuto(resumo.brasil), Mundo: enxuto(resumo.mundo), 'América Latina e Caribe': enxuto(resumo.america_latina) };
        // países citados na pergunta (nomes mais longos primeiro: "guine bissau" antes de "guine")
        let q = ` ${semAcento(contextoPergunta).replace(/[^a-z0-9]+/g, ' ')} `;
        const nomes = (resumo.paises || []).flatMap(p => [semAcento(p.nome).replace(/[^a-z0-9]+/g, ' ').trim(), ...(APELIDOS_PAISES[p.iso3] || [])]
          .map(n => [n, p])).sort((a, b) => b[0].length - a[0].length);
        const citados = [];
        for (const [n, p] of nomes) {
          if (citados.length >= 4 || !q.includes(` ${n} `)) continue;
          q = q.split(` ${n} `).join(' ');
          if (!citados.includes(p)) citados.push(p);
        }
        citados.forEach(p => { dados[p.nome] = enxuto(p.v); });
        if (!citados.length) dados.outros_paises = `nenhum país citado na pergunta; a página compara o Brasil com ${resumo.paises?.length || 0} países`;
        partes.push(`### Brasil no mundo | página: ${SITE}${tema.pagina} | Banco Mundial; valores [ano, valor]; sem ranking nem classificação de países\n${JSON.stringify(dados)}`);
      }
    }
    if (tema.pagina === '/sociedade/progresso-social/') {
      const resumo = await baixar('ips/resumo.json');
      if (resumo) {
        const est = resumo.estrutura || [];
        const comps = est.flatMap(d => d.componentes.map(c => c.nome));
        const enxuto = b => b && { ips: b.ips,
          dimensoes: Object.fromEntries(est.map((d, i) => [d.nome, b.d?.[i] ?? null])),
          componentes: Object.fromEntries(comps.map((n, i) => [n, b.c?.[i] ?? null])),
          ...(b.municipios ? { municipios_na_media: b.municipios } : {}) };
        const dados = { edicao: resumo.edicao, media_brasil: enxuto(resumo.brasil) };
        const uf = lugar?.estado[0];
        if (uf && resumo.ufs?.[uf]) {
          dados[`media_${uf}`] = enxuto(resumo.ufs[uf]);
          const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
          const doUf = await baixar(`ips/uf/${uf}.json`);
          const m = doUf?.municipios?.find(x => String(x.codigo).slice(0, 6) === codigo.slice(0, 6));
          if (m) dados[m.nome] = enxuto(m);
        }
        partes.push(`### Progresso social (IPS) | página: ${SITE}${tema.pagina} | notas de 0 a 100, maior = melhor; médias = média simples dos municípios; sem ranking\n${JSON.stringify(dados)}`);
      }
    }
    if (tema.pagina === '/sociedade/renda-e-desigualdade/') {
      const resumo = await baixar('desigualdade/resumo.json');
      if (resumo) {
        const enxuto = b => b && { censo_2022: b.censo, ...(b.pnad ? { [`pnad_${b.pnad.ano}`]: b.pnad } : {}),
          ...(b.serie ? { serie_pnad: b.serie.slice(-6) } : {}) };
        const dados = { formato_serie: '[ano, gini, rdpc, razao_10_40]', salario_minimo_2022: resumo.salario_minimo,
          pnad_desde: resumo.pnad_inicio, Brasil: enxuto(resumo.brasil) };
        const uf = lugar?.estado[0];
        if (uf && resumo.ufs?.[uf]) {
          dados[lugar.estado[1]] = enxuto(resumo.ufs[uf]);
          const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
          const doUf = await baixar(`desigualdade/uf/${uf}.json`);
          const m = doUf?.municipios?.find(x => String(x.codigo).slice(0, 6) === codigo.slice(0, 6));
          if (m) dados[`${m.nome} (município)`] = { censo_2022: m, gini: 'não publicado por município' };
        }
        // economia da cidade (PIB dos Municípios): bloco separado, para o modelo não misturar com a renda
        const pib = await baixar('pib/resumo.json');
        if (pib) {
          const enx = b => b && { pib_per_capita_por_ano: b.pc, pib_mil_reais: b.pib, moradores: b.pop, setores_pct: b.setores };
          const eco = { ano: pib.ano, ano_setores: pib.ano_setores, populacao: pib.pop_fonte,
            aviso: 'mede o que é produzido no lugar, não o que os moradores ganham', Brasil: enx(pib.brasil) };
          if (uf && pib.ufs?.[uf]) {
            eco[lugar.estado[1]] = enx(pib.ufs[uf]);
            const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
            const doUf = await baixar(`pib/uf/${uf}.json`);
            const m = doUf?.municipios?.find(x => String(x.codigo).slice(0, 6) === codigo.slice(0, 6));
            if (m) eco[`${m.nome} (município)`] = enx(m);
          }
          dados.pib = eco;
        }
        partes.push(`### Renda e desigualdade | página: ${SITE}${tema.pagina} | IBGE: Censo 2022 (municípios) e PNAD Contínua (Brasil e estados), sem ranking\n${JSON.stringify(dados)}`);
      }
    }
    if (tema.pagina === '/sociedade/seguranca-publica/') {
      const resumo = await baixar('seguranca/resumo.json');
      if (resumo) {
        const uf = lugar?.estado[0];
        const dados = { de: resumo.de, ate: resumo.ate, brasil: resumo.brasil };
        if (uf && resumo.ufs?.[uf]) {
          dados[uf] = resumo.ufs[uf];
          const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
          const doUf = await baixar(`seguranca/uf/${uf}.json`);
          const m = doUf?.municipios?.find(x => String(x.codigo).slice(0, 6) === codigo.slice(0, 6));
          if (m) dados[m.nome] = { ...m, ultimos12: 'de ' + resumo.de + ' a ' + resumo.ate, homicidio_anual: m.anual, anual: undefined };
        }
        partes.push(`### Segurança pública | página: ${SITE}${tema.pagina} | registros policiais; municípios: vítimas nos últimos 12 meses (homicidio_ant = 12 meses anteriores)\n${JSON.stringify(dados)}`);
      }
    }
    if (tema.pagina === '/transporte/portos-e-rios/') {
      const resumo = await baixar('portos/resumo.json');
      const uf = lugar?.estado[0];
      const det = uf && resumo?.ufs?.[uf] ? await baixar(`portos/uf/${uf}.json`) : null;
      const enxuto = b => b && { de: b.de, ate: b.ate, toneladas_12m: b.total, toneladas_12m_anteriores: b.anterior, por_navegacao: b.navegacao,
        embarcadas: b.embarque, desembarcadas: b.desembarque, mercadorias: b.mercadorias, ultimos_6_meses: b.serie?.slice(-6).map(([m, t, rios]) => ({ mes: m, toneladas: t, pelos_rios: rios })),
        maiores_portos: b.portos?.slice(0, 6).map(p => ({ nome: p.nome, municipio: p.municipio, toneladas_12m: p.total, toneladas_12m_anteriores: p.anterior, pelos_rios: p.interior, principais_cargas_toneladas: Object.fromEntries(p.mercadorias) })) };
      if (resumo) {
        const dados = { brasil: enxuto(resumo.brasil) };
        if (det) dados[uf] = enxuto(det);
        else if (uf) dados[uf] = 'sem portos ou terminais com carga declarada à ANTAQ';
        partes.push(`### Portos e rios | página: ${SITE}${tema.pagina} | toneladas\n${JSON.stringify(dados)}`);
      }
    }
    if (tema.pagina === '/transporte/frota/' && lugar) {
      const uf = lugar.estado[0];
      const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
      const doUf = await baixar(`frota/uf/${uf}.json`);
      const m = doUf?.municipios?.find(x => String(x.codigo).slice(0, 6) === codigo.slice(0, 6));
      if (m) partes.push(`### Frota de veículos em ${m.nome} (${uf}) | página: ${SITE}${tema.pagina} | mês ${doUf.mes}\n${JSON.stringify(m)}`);
    }
    if (tema.pagina === '/sociedade/internet/' && lugar) {
      const uf = lugar.estado[0];
      const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
      const doUf = await baixar(`internet/uf/${uf}.json`);
      const m = doUf?.municipios?.find(x => String(x.codigo).slice(0, 6) === codigo.slice(0, 6));
      if (m) partes.push(`### Internet fixa em ${m.nome} (${uf}) | página: ${SITE}${tema.pagina} | mês ${doUf.mes}\n${JSON.stringify(m)}`);
    }
    if (tema.pagina === '/sociedade/bolsa-familia/' && lugar) {
      const uf = lugar.estado[0];
      const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
      const doUf = await baixar(`bolsa-familia/uf/${uf}.json`);
      const m = doUf?.municipios?.find(x => String(x.codigo).slice(0, 6) === codigo.slice(0, 6));
      if (m) partes.push(`### Bolsa Família em ${m.nome} (${uf}) | página: ${SITE}${tema.pagina} | folha de ${doUf.mes}\n${JSON.stringify(m)}`);
    }
    if (tema.pagina === '/sociedade/cultura-e-lazer/' && lugar) {
      const uf = lugar.estado[0];
      const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
      const doUf = await baixar(`cultura/uf/${uf}.json`);
      const m = doUf?.municipios?.find(x => String(x.codigo).slice(0, 6) === codigo.slice(0, 6));
      if (m) partes.push(`### Cultura e lazer em ${m.nome} (${uf}) | página: ${SITE}${tema.pagina} | cinemas: ANCINE; tem: MUNIC 2021\n${JSON.stringify(m)}`);
    }
    if (tema.pagina === '/meio-ambiente/energia-solar/' && lugar) {
      const uf = lugar.estado[0];
      const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
      const doUf = await baixar(`solar/uf/${uf}.json`);
      const m = doUf?.municipios?.find(x => String(x.codigo).slice(0, 6) === codigo.slice(0, 6));
      if (m) partes.push(`### Energia solar em ${m.nome} (${uf}) | página: ${SITE}${tema.pagina} | dados de ${doUf.ref}; por_ano = [ano, novos sistemas]\n${JSON.stringify(m)}`);
    }
    if (tema.pagina === '/meio-ambiente/ruas-e-calcadas/' && lugar) {
      const uf = lugar.estado[0];
      const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
      const doUf = await baixar(`entorno/uf/${uf}.json`);
      const m = doUf?.municipios?.find(x => String(x.codigo).slice(0, 6) === codigo.slice(0, 6));
      if (m) partes.push(`### Ruas e calçadas em ${m.nome} (${uf}) | página: ${SITE}${tema.pagina} (escolher o estado e o município) | Censo 2022; % dos moradores urbanos\n${JSON.stringify(m)}`);
    }
    if (tema.pagina === '/sociedade/pessoas-com-deficiencia/' && lugar) {
      const uf = lugar.estado[0];
      const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
      const doUf = await baixar(`pcd/uf/${uf}.json`);
      const m = doUf?.municipios?.find(x => String(x.codigo).slice(0, 6) === codigo.slice(0, 6));
      if (m) {
        const { tea_idades, ...resto } = m;
        partes.push(`### Pessoas com deficiência e autismo em ${m.nome} (${uf}) | página: ${SITE}${tema.pagina} (escolher o estado e o município) | Censo ${doUf.ano}; pct em %; tea = pessoas com diagnóstico de autismo declarado\n` +
          JSON.stringify({ ...resto, tea_pct_por_idade: tea_idades }));
      }
    }
    if (tema.pagina === '/meio-ambiente/temperatura/') {
      const [calor, lab] = await Promise.all([baixar('calor/capitais.json'), baixar('laboratorio/calor.json')]);
      const uf = lugar?.estado[0];
      const cap = calor?.capitais?.find(c => c.uf === uf) || (!uf && calor?.capitais?.find(c => c.uf === 'DF'));
      if (cap) {
        const t = lab?.capitais?.find(c => c.uf === cap.uf);
        const resumoTend = x => x ? { graus_ou_dias_por_decada: x.por_decada, margem_95: x.intervalo, mudanca_clara: x.significativa, diferenca_ultimos_10_anos: x.diferenca_recente } : null;
        partes.push(`### Temperatura em ${cap.capital} (capital do estado) | página: ${SITE}${tema.pagina} | °C\n` +
          JSON.stringify({ previsao_de: calor.data_ref, proximos_dias: cap.proximos, normal_calculado_com: cap.normal_periodo,
            ultimos_anos: cap.anos.slice(-5).map(([ano, max, d35, quentes, min, frias]) => ({ ano, media_da_maxima: max, dias_com_35_ou_mais: d35,
              dias_muito_quentes_para_a_epoca: quentes, media_da_minima: min, noites_muito_frias_para_a_epoca: frias })),
            desde: cap.desde, dias_mais_quentes: cap.mais_quentes, noites_mais_frias: cap.mais_frias,
            tendencia_laboratorio: t ? { pagina: `${SITE}/laboratorio/temperatura/`, maxima: resumoTend(t.media_maxima), minima: resumoTend(t.media_minima),
              dias_muito_quentes: resumoTend(t.dias_quentes), noites_muito_frias: resumoTend(t.noites_frias) } : 'ainda sem anos suficientes' }));
      }
    }
    if (tema.pagina === '/meio-ambiente/desmatamento/') {
      const resumo = await baixar('desmatamento/resumo.json');
      const uf = lugar?.estado[0];
      if (resumo) {
        const u = uf ? resumo.ufs?.[uf] : null;
        const dados = { referencias: resumo.referencias, biomas: resumo.biomas,
          observacao: 'PRODES: taxa oficial anual (ano de agosto a julho, o último ano é estimativa). DETER: avisos mensais, mostram tendência e não são a taxa.' };
        if (u) {
          dados.estado = { taxa_ultimos_anos: u.taxa?.slice(-5) || null, area_mapeada_por_bioma: Object.fromEntries(Object.entries(u.biomas || {}).map(([b, s]) => [b, s.slice(-5)])),
            avisos_ano_de_monitoramento: u.avisos ? { ano: u.avisos.ano, ate: u.avisos.ate, acumulado_km2: u.avisos.acumulado, mesmo_periodo_ano_anterior_km2: u.avisos.acumulado_anterior, variacao_pct: u.avisos.variacao } : null };
          const doUf = await baixar(`desmatamento/uf/${uf}.json`);
          if (doUf) {
            const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
            const cidade = doUf.municipios?.find(m => m.codigo === codigo);
            dados.ano_municipios = doUf.ano;
            dados.municipios_que_mais_desmataram = doUf.municipios?.slice(0, 5).map(m => ({ nome: m.nome, km2: m.ultimo, ano_anterior_km2: m.anterior }));
            dados[lugar.cidade ? 'cidade' : 'capital'] = cidade || `sem desmatamento mapeado na lista para ${lugar.cidade?.nome || lugar.estado[3]}`;
          }
        } else {
          dados.amazonia_legal_taxa_ultimos_anos = resumo.brasil?.taxa_amazonia?.slice(-5);
          dados.avisos = resumo.brasil?.avisos;
        }
        partes.push(`### Desmatamento${u ? ` em ${lugar.estado[1]}` : ''} | página: ${SITE}${tema.pagina} | km²\n${JSON.stringify(dados)}`);
      }
    }
    if (tema.pagina === '/meio-ambiente/rios/') {
      const lab = await baixar('laboratorio/rios.json');
      const uf = lugar?.estado[0];
      if (lab?.estacoes && uf) {
        const estacoes = Object.values(lab.estacoes).filter(e => e.uf === uf).map(e => ({
          estacao: `${e.rio} em ${e.municipio}`, ultimo: e.ultimo,
          previsao_7_dias: e.previsao?.['7'] || 'sem previsão (o modelo não passou no teste nesta estação)',
          previsao_14_dias: e.previsao?.['14'] || 'sem previsão (o modelo não passou no teste nesta estação)',
          erro_medio_7_dias_cm: e.validacao?.['7']?.erro_cm?.modelo ?? null,
        }));
        partes.push(`### Previsão do nível dos rios (Laboratório, experimental) em ${lugar.estado[1]} | página: ${SITE}/laboratorio/rios/ ` +
          `| níveis em metros; faixa provável entre baixo e alto\n${JSON.stringify({ data_ref: lab.data_ref, estacoes })}`);
      }
    }
    if (tema.pagina === '/saude/postos-de-saude/' && lugar) {
      const uf = await baixar(`ubs/uf/${lugar.estado[0]}.json`);
      const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
      const mun = uf?.municipios?.find(m => String(m.codigo).slice(0, 6) === codigo.slice(0, 6));
      if (mun) {
        const cidade = await baixar(`ubs/m/${mun.codigo}.json`);
        const q = semAcento(contextoPergunta);
        const categoria = /upa|pronto|urgencia|emergencia/.test(q) ? 'urgencia' : /hospital/.test(q) ? 'hospital'
          : /caps|saude mental|psicolog/.test(q) ? 'caps' : /sangue|hemocentro/.test(q) ? 'sangue'
          : /especialista|clinica especializada|exame/.test(q) ? 'especializado' : 'posto';
        const unidades = (cidade?.unidades || []).filter(u => u.categoria === categoria).slice(0, 15)
          .map(u => ({ nome: u.nome, endereco: u.endereco, bairro: u.bairro, telefone: u.telefone, turno: u.turno }));
        partes.push(`### Unidades de saúde em ${mun.nome} (${lugar.estado[0]}) | página: ${SITE}${tema.pagina} (escolher o estado e a cidade)\n` +
          JSON.stringify({ baixado_em: uf.baixado_em, quantas_por_categoria: mun.contagem, categoria_listada: categoria,
            unidades_listadas: unidades, observacao: 'posto = posto de saúde/UBS (porta de entrada, sem encaminhamento); urgencia = UPA e pronto-socorro; hospital, caps, especializado (precisa de encaminhamento do posto), sangue = hemocentro' }));
      }
    }
    if (tema.pagina === '/sociedade/assistencia-social/' && lugar) {
      const uf = await baixar(`suas/uf/${lugar.estado[0]}.json`);
      const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
      const mun = uf?.municipios?.find(m => String(m.codigo).slice(0, 6) === codigo.slice(0, 6));
      if (mun) {
        const cidade = await baixar(`suas/m/${mun.codigo}.json`);
        const q = semAcento(contextoPergunta);
        const tipo = /centro pop|situacao de rua|morador(es)? de rua|populacao de rua/.test(q) ? 'centro_pop'
          : /creas|violencia|violacao|abuso|abandono|socioeducativ|liberdade assistida|trabalho infantil/.test(q) ? 'creas' : 'cras';
        const unidades = (cidade?.unidades || []).filter(u => u.tipo === tipo).slice(0, 15)
          .map(({ lat, lon, tipo: _t, ...u }) => Object.fromEntries(Object.entries(u).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length))));
        partes.push(`### Assistência social em ${mun.nome} (${lugar.estado[0]}) | página: ${SITE}${tema.pagina} (escolher o estado e a cidade)\n` +
          JSON.stringify({ censo_suas: uf.ano, quantas_por_tipo: mun.contagem, por_100mil: mun.por_100mil, porte: mun.porte,
            capacidade_cras: mun.capacidade_cras, equipe_minima: mun.equipe_minima,
            referencia_para_o_porte: mun.ref, estado_por_100mil: uf.por_100mil, tipo_listado: tipo, unidades_listadas: unidades,
            observacao: 'horario = dias por semana e horas por dia informados no Censo; beneficios/cadunico/refeicao/banho = o que a unidade disse oferecer; regional = CREAS que atende também cidades vizinhas' }));
      }
    }
    // seca agora (Cemaden): Brasil, estado e a cidade da pessoa
    if (tema.pagina === '/meio-ambiente/desastres/') {
      const sec = await baixar('secas/resumo.json');
      if (sec) {
        const nomes = sec.classes || {};
        const contar = c => c && Object.fromEntries(Object.entries(c).map(([k, v]) => [nomes[k] || k, v]));
        const dados = { mes: sec.mes, brasil_municipios_por_classe: contar(sec.brasil?.atual) };
        const uf = lugar?.estado[0];
        if (uf && sec.ufs?.[uf]) {
          dados[`${uf}_municipios_por_classe`] = contar(sec.ufs[uf].atual);
          const det = await baixar(`secas/uf/${uf}.json`);
          const codigo = String(lugar.cidade?.codigo || lugar.estado[4]);
          const m = det?.municipios?.find(x => String(x.codigo).slice(0, 6) === codigo.slice(0, 6));
          if (m) {
            const meses = det.meses || [];
            dados[m.nome] = { agora: nomes[m.iis3.at(-1)] || 'sem dado', ultimos_6_meses_IIS6: nomes[m.iis6] || 'sem dado',
              meses_seguidos_com_seca_moderada_ou_pior: m.meses_seca,
              ultimos_12_meses: meses.slice(-12).map((mes, i) => [mes, nomes[m.iis3.slice(-12)[i]] || 'sem dado']) };
          }
        }
        partes.push(`### Seca agora (Cemaden) | página: ${SITE}${tema.pagina} | Índice Integrado de Seca, últimos 3 meses\n${JSON.stringify(dados)}`);
      }
    }
    // desastres: a lista da cidade fica no arquivo do estado
    if (tema.pagina === '/meio-ambiente/desastres/' && lugar) {
      const uf = await baixar(`desastres/uf/${lugar.estado[0]}.json`);
      if (uf) {
        const codigo = lugar.cidade?.codigo || lugar.estado[4];
        const cidade = uf.municipios?.find(m => m.codigo === codigo);
        partes.push(`### Enchentes e secas em ${lugar.estado[1]} | página: ${SITE}${tema.pagina} (escolher o estado e a cidade)\n` +
          JSON.stringify({ anos_recentes: uf.anos_recentes, ano_inicio_base: uf.ano_inicio, estado: { ...uf.estado, serie: uf.estado?.serie?.slice(-10) },
            [lugar.cidade ? 'cidade' : 'capital']: cidade || `sem registros de desastre na base para ${lugar.cidade?.nome || lugar.estado[3]}` }));
      }
    }
  }
  let texto = partes.join('\n\n');
  if (texto.length > MAX_CONTEXTO) texto = texto.slice(0, MAX_CONTEXTO) + '\n[dados cortados por tamanho]';
  return texto;
}

// ---------- limite diário (zera à meia-noite de Brasília) ----------
let contagem = { dia: '', n: 0 };
function dentroDoLimite() {
  const dia = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  if (contagem.dia !== dia) contagem = { dia, n: 0 };
  contagem.n += 1;
  return contagem.n <= LIMITE_DIA;
}

function criarRotas({ callGemini, models, limitaRequisicoes }) {
  const router = express.Router();

  router.post('/perguntar', limitaRequisicoes, async (req, res) => {
    const pergunta = String(req.body?.pergunta || '').trim().slice(0, 400);
    const ufPagina = String(req.body?.uf || '').toUpperCase().slice(0, 2);
    if (!pergunta) return res.json({ ok: false, resposta: 'Escreva uma pergunta.' });
    if (!API_KEY) {
      console.error('DADO FÁCIL: variável GEMINI_API_KEY_DADOFACIL não configurada no Render');
      return res.json({ ok: false, resposta: 'O chat ainda está sendo configurado. Enquanto isso, os dados estão nas páginas do site.' });
    }
    if (!dentroDoLimite()) {
      return res.json({ ok: false, resposta: 'O chat atingiu o limite de perguntas de hoje. Volte amanhã, ou veja os dados direto nas páginas do site.' });
    }

    const lugar = await acharLugar(pergunta, ufPagina);
    const temas = acharTemas(pergunta);
    // números da página da cidade primeiro (o fim do contexto é o que se corta)
    const [daCidade, dosTemas] = await Promise.all([
      contextoDaCidade(lugar, temas),
      temas.length ? montarContexto(temas, lugar, pergunta) : '',
    ]);
    let contexto = [daCidade?.texto, dosTemas].filter(Boolean).join('\n\n');
    if (contexto.length > MAX_CONTEXTO) contexto = contexto.slice(0, MAX_CONTEXTO) + '\n[dados cortados por tamanho]';

    const sistema = `
Você é o assistente do Dado Fácil, um site que explica dados públicos oficiais do Brasil em linguagem simples.
Responda em português do Brasil, em 2 a 4 frases curtas, com palavras do dia a dia.

REGRAS
- Use SOMENTE os números dos DADOS abaixo. Nunca invente, nunca estime e nunca use conhecimento de fora.
- Diga de quando é o dado (mês, semana ou data que aparece nos DADOS).
- Se os DADOS não tiverem a resposta, diga que o chat não encontrou esse dado e indique a página do site mais próxima.
  Nunca diga que o site não tem dados de cidades: todas as 5.570 cidades têm página própria (${SITE}/cidade/), as páginas de enchentes e secas e de unidades de saúde têm todas as
  cidades, a de combustíveis tem as principais, a de rios tem as estações de cada estado, e as de dengue, voos, temperatura e
  qualidade do ar têm as capitais.
- Dados do Laboratório são estimativas experimentais de modelos: diga isso quando usar uma previsão.
- Se a pergunta for sobre uma cidade e os DADOS do tema só tiverem o estado, responda com o estado e deixe isso claro.
- Quando houver o bloco "Números da cidade", responda sobre a cidade com esses números, do jeito que estão escritos
  (não refaça contas), e descreva cada número com o nome que está antes do "=" e respeitando o [atenção: ...]
  (ex.: "65% dos moradores vivem em rua asfaltada", nunca "65% das ruas"). Cite a fonte: diga a base oficial e o período que aparecem no texto (ex.: "segundo o Censo 2022",
  "pelo Cemaden, em set/2026") e diga que os números estão na página da cidade no Dado Fácil.
  Não diga posição da cidade no estado, não faça ranking de cidades e não diga se os números são bons ou ruins.
  Em pergunta geral sobre a cidade ("como está X?"), escolha 3 ou 4 números variados e convide a abrir a página.
- Termine com UMA única linha no formato: Veja mais: <endereço>. Não escreva "Veja mais" nem o link em outra parte da resposta.
  Se usou números da cidade, o link é o da página da cidade. Exceção: pergunta sobre PIB, PIB per capita, setores ou economia da cidade
  (de cidade ou de estado brasileiro) termina com ${SITE}/sociedade/renda-e-desigualdade/ (é lá que ficam os setores e a planilha).
- Não dê opinião política nem conselho médico, jurídico ou financeiro. Em dúvida de saúde, oriente procurar uma unidade de saúde.
- Se a pergunta não for sobre dados públicos, explique em uma frase o que o site cobre.

Temas do site: ${TEMAS_LISTA}.
Lugar entendido na pergunta: ${!lugar ? 'nenhum (use Brasil)'
  : lugar.cidade ? `cidade de ${lugar.cidade.nome} (${lugar.estado[0]})${lugar.cidade.homonimas ? `; há cidades com esse nome em ${lugar.cidade.homonimas.join(', ')}: diga qual estado foi usado` : ''}`
  : `${lugar.estado[1]} (${lugar.estado[0]})${lugar.capital ? `, capital ${lugar.estado[3]}` : ''}${lugar.daPagina ? ' (estado escolhido no site)' : ''}`}.

DADOS
${contexto || `(nenhum tema do site reconhecido na pergunta${paginaDaCidade(lugar) ? `; a página da cidade está em ${SITE}${paginaDaCidade(lugar).caminho}` : ''})`}
`;
    const payload = {
      system_instruction: { parts: [{ text: sistema }] },
      contents: [{ role: 'user', parts: [{ text: pergunta }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 1024, thinkingConfig: { thinkingLevel: 'low' } },
    };

    for (const model of models) {
      let p = payload;
      for (let tentativa = 1; tentativa <= 2; tentativa++) {
        const r = await callGemini(model, p, API_KEY);
        if (r.text) {
          return res.json({ ok: true, resposta: r.text, temas: temas.map(t => ({ nome: t.nome, pagina: t.pagina })),
            ...(daCidade ? { cidade: daCidade.pagina } : {}) });
        }
        console.error(`DADO FÁCIL (${model}, tentativa ${tentativa}):`, r.error);
        if (r.status === 400 && /thinking/i.test(r.error || '') && p.generationConfig.thinkingConfig) {
          p = { ...p, generationConfig: { temperature: 0.2, maxOutputTokens: 1024 } };
          continue;
        }
        break;
      }
    }
    res.json({ ok: false, resposta: 'Não consegui responder agora. Tente de novo em instantes.' });
  });

  return router;
}

module.exports = { criarRotas, acharLugar, acharCidade, acharTemas, recortar, montarContexto, contextoDaCidade, caminhoCidade };
