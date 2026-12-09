import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import { Prisma } from '@prisma/client';
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  catch(error: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const status =
      error.code === 'P2002' ? 409 : error.code === 'P2025' ? 404 : 500;
    host
      .switchToHttp()
      .getResponse()
      .status(status)
      .json({
        statusCode: status,
        message:
          status === 409
            ? 'Ya existe un registro con esos datos'
            : status === 404
              ? 'Registro no encontrado'
              : 'No se pudo completar la operación',
      });
  }
}
