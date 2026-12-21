import { IsBoolean, IsNumber, IsUUID, Max, Min } from 'class-validator';

/** Presença por rosto: a pessoa já foi identificada no navegador (nada de imagem aqui). */
export class FaceCheckinDto {
  @IsUUID()
  memberId!: string;

  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-1)
  @Max(1)
  score!: number;

  /** true quando a pessoa foi confirmada à mão (pontuação na faixa de dúvida ou busca por nome). */
  @IsBoolean()
  confirmed!: boolean;
}
