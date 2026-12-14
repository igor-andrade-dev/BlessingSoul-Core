import { config } from '../server/config.mjs';
import { storage } from '../server/r2.mjs';

const options = config();
if (!options.r2) {
  console.error('R2 não configurado: defina as cinco variáveis no .env e salve o arquivo.');
  process.exit(2);
}
try {
  await storage(options.r2).ping();
  console.log('R2: conexão aceita (bucket Standard alcançável). Host público e Classe A não são exibidos.');
} catch {
  console.error('R2: falha na autenticação ou no bucket. Nada foi gravado.');
  process.exit(1);
}
