import { Injectable } from '@nestjs/common';
import { FinancialPayerProfile } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { normalizeCpf } from '../../common/cpf';
import { CreatePayerProfileDto } from './dto/create-payer-profile.dto';
import { replaceContactWithoutHistory } from './payer-contact.util';

@Injectable()
export class PayerProfilesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Rota pública: cria o cadastro, ou o atualiza só se o CPF ainda não tem pagamento feito. */
  async upsertForTenant(
    tenantId: string,
    dto: CreatePayerProfileDto,
  ): Promise<FinancialPayerProfile> {
    const cpf = normalizeCpf(dto.cpf);
    const contact = {
      name: dto.name.trim(),
      email: dto.email.trim().toLowerCase(),
      phone: dto.phone?.replace(/\D/g, '') ?? null,
    };

    // `update` vazio: cadastro existente só muda pela regra abaixo.
    const profile = await this.prisma.financialPayerProfile.upsert({
      where: {
        tenantId_cpf: { tenantId, cpf },
      },
      create: { tenantId, cpf, ...contact },
      update: {},
    });
    const replaced = await replaceContactWithoutHistory(
      this.prisma,
      profile,
      contact,
    );
    return replaced ? { ...profile, ...contact } : profile;
  }
}
