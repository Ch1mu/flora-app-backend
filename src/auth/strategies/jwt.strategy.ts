import { currentTenant } from '../../platform/context';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { UsersService } from '../../users/users.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly usersService: UsersService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
    });
  }

  async validate(payload: { sub: number; email: string; tenantId: string }) {
    const ctx = currentTenant();
    if (payload.tenantId !== ctx.tenant.id)
      throw new UnauthorizedException('Token de otra organización');
    const user = await this.usersService.findSafeById(payload.sub);
    if (!user || !user.isActive) throw new UnauthorizedException();
    const { branches, ...safe } = user;
    const actor = { ...safe, branchIds: branches.map((b) => b.branchId) };
    ctx.actor = actor;
    return {
      ...actor,
      tenant: { slug: ctx.tenant.slug, name: ctx.tenant.name },
      features: ctx.tenant.features,
      plan: ctx.tenant.plan,
    };
  }
}
