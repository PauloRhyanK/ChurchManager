import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsUUID } from 'class-validator';

/** `?ids=a,b` → `['a', 'b']`. */
const csv = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.split(',').map((s) => s.trim()).filter(Boolean) : value;

/** Query de `GET assets/status`: de 1 a 100 UUIDs separados por vírgula. */
export class AssetStatusQueryDto {
  @Transform(csv)
  @IsArray({ message: 'Informe os ids dos arquivos.' })
  @ArrayMinSize(1, { message: 'Informe ao menos um id.' })
  @ArrayMaxSize(100, { message: 'Informe no máximo 100 ids.' })
  @IsUUID('all', { each: true, message: 'Id de arquivo inválido.' })
  ids!: string[];
}
