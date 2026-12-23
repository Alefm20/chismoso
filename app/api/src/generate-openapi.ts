import { writeFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { buildOpenApi } from './openapi.js';

const app = await NestFactory.create(AppModule, { logger: false });
// Determinista: el orden de los paths y de los esquemas no depende del orden en que se
// registran los módulos, así que el diff de openapi.json solo refleja cambios reales.
const sortKeys = <T extends object>(o: T | undefined) => (o ? Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : o);
const doc = buildOpenApi(app);
doc.paths = sortKeys(doc.paths) as typeof doc.paths;
if (doc.components?.schemas) doc.components.schemas = sortKeys(doc.components.schemas) as typeof doc.components.schemas;
writeFileSync('openapi.json', JSON.stringify(doc, null, 2));
await app.close();
