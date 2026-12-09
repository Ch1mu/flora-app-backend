import { AuditExceptionFilter } from './audit/audit-exception.filter';
import { HttpAdapterHost } from '@nestjs/core';
import { PlatformService } from './platform/platform.service';
import { PrismaExceptionFilter } from './platform/prisma-exception.filter';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    logger:
      process.env.NODE_ENV === 'production' ? ['error', 'warn'] : undefined,
  });
  const config = app.get(ConfigService);

  app.setGlobalPrefix('api');
  app.use(helmet());
  app.useGlobalFilters(
    new PrismaExceptionFilter(),
    new AuditExceptionFilter(
      app.get(HttpAdapterHost),
      app.get(PlatformService),
    ),
  );
  app.enableCors({
    origin: config.get<string>('FRONTEND_URL') || 'http://localhost:4200',
    credentials: true,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  await app.listen(config.get<number>('PORT') || 3000, '0.0.0.0');
}

void bootstrap();
