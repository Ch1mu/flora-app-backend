import { currentTenant } from '../platform/context';
import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { UsersService } from '../users/users.service';
import { LoginDto } from './dto/login.dto';

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
  ) {}

  async login(dto: LoginDto) {
    const user = await this.usersService.findByEmail(dto.email);
    if (!user || !(await bcrypt.compare(dto.password, user.passwordHash))) {
      throw new UnauthorizedException('Credenciales invalidas');
    }
    if (!user.isActive) {
      throw new ForbiddenException('Usuario inactivo');
    }

    const fullUser = await this.usersService.findSafeById(user.id);
    const { tenant } = currentTenant();
    const safeUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      isActive: user.isActive,
      role: user.role,
      branchIds: fullUser!.branches.map((b) => b.branchId),
      tenant: { slug: tenant.slug, name: tenant.name },
      features: tenant.features,
      plan: tenant.plan,
    };
    currentTenant().actor = safeUser;
    return {
      accessToken: await this.jwtService.signAsync({
        sub: user.id,
        email: user.email,
        tenantId: tenant.id,
      }),
      user: safeUser,
    };
  }
}
