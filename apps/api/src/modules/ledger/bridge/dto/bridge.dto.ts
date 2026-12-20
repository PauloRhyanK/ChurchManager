import { Matches } from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class BackfillQueryDto {
  @Matches(DAY, { message: 'Data inicial inválida (AAAA-MM-DD).' }) from!: string;
  @Matches(DAY, { message: 'Data final inválida (AAAA-MM-DD).' }) to!: string;
}
