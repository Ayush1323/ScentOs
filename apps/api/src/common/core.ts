import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  PipeTransform,
  applyDecorators,
  Body,
  Query,
} from '@nestjs/common';
import { ApiBody, ApiQuery } from '@nestjs/swagger';
import { ThrottlerException } from '@nestjs/throttler';
import type { Response } from 'express';
import { z, type ZodTypeAny } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { loadConfig, type AppConfig } from '@scent/config';
import { PrismaClient, Prisma } from '@scent/database';

@Injectable()
export class ConfigService {
  readonly values: AppConfig = loadConfig();
  get<K extends keyof AppConfig>(key: K): AppConfig[K] {
    return this.values[key];
  }
  get isProduction(): boolean {
    return this.values.NODE_ENV === 'production';
  }
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit() {
    await this.$connect();
  }
  async onModuleDestroy() {
    await this.$disconnect();
  }
}

/** Domain error with a stable machine-readable code. */
export class AppError extends HttpException {
  constructor(status: HttpStatus, code: string, message: string, details?: unknown) {
    super({ statusCode: status, error: HttpStatus[status] ?? 'Error', message, code, details }, status);
  }
}
export const notFound = (what = 'Resource') => new AppError(HttpStatus.NOT_FOUND, 'NOT_FOUND', `${what} not found`);
export const forbidden = (message = 'You do not have permission to do that') => new AppError(HttpStatus.FORBIDDEN, 'FORBIDDEN', message);
export const conflict = (code: string, message: string, details?: unknown) => new AppError(HttpStatus.CONFLICT, code, message, details);
export const badRequest = (code: string, message: string, details?: unknown) => new AppError(HttpStatus.BAD_REQUEST, code, message, details);

export class ZodValidationPipe implements PipeTransform {
  constructor(private readonly schema: ZodTypeAny) {}
  transform(value: unknown) {
    const result = this.schema.safeParse(value ?? {});
    if (!result.success) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        code: 'VALIDATION_FAILED',
        message: result.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
        details: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    return result.data;
  }
}

/** Validated body + OpenAPI schema from a Zod schema. */
export const ZBody = (schema: ZodTypeAny) => Body(new ZodValidationPipe(schema));
export const ZQuery = (schema: ZodTypeAny) => Query(new ZodValidationPipe(schema));
export const ApiZodBody = (schema: ZodTypeAny) =>
  applyDecorators(ApiBody({ schema: zodToJsonSchema(schema as never, { target: 'openApi3' }) as Record<string, unknown> }));
export const ApiZodQuery = (schema: ZodTypeAny) => {
  const json = zodToJsonSchema(schema as never, { target: 'openApi3' }) as { properties?: Record<string, object> };
  return applyDecorators(
    ...Object.entries(json.properties ?? {}).map(([name, s]) => ApiQuery({ name, required: false, schema: s as never })),
  );
};

export const idParam = z.string().uuid();
export const UuidPipe = new ZodValidationPipe(idParam);

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');
  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (exception instanceof ThrottlerException) {
      return res.status(429).json({ statusCode: 429, error: 'Too Many Requests', code: 'RATE_LIMITED', message: 'Too many requests, slow down' });
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'object') return res.status(status).json({ statusCode: status, ...(body as object) });
      return res.status(status).json({ statusCode: status, error: HttpStatus[status], message: body });
    }
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002')
        return res.status(409).json({ statusCode: 409, error: 'Conflict', code: 'DUPLICATE', message: 'A record with these details already exists' });
      if (exception.code === 'P2025') return res.status(404).json({ statusCode: 404, error: 'Not Found', code: 'NOT_FOUND', message: 'Not found' });
      if (exception.code === 'P2003')
        return res.status(409).json({ statusCode: 409, error: 'Conflict', code: 'IN_USE', message: 'This record is referenced by other records' });
    }
    // Never leak internals (stack traces, SQL, secrets) to clients.
    this.logger.error((exception as Error)?.stack ?? String(exception));
    res.status(500).json({ statusCode: 500, error: 'Internal Server Error', code: 'INTERNAL', message: 'Something went wrong' });
  }
}

export function paginate(page = 1, pageSize = 25) {
  return { skip: (page - 1) * pageSize, take: pageSize };
}
