import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class ReasonDto {
  @IsString({ message: '原因必须填写' })
  @MaxLength(255, { message: '原因不能超过 255 字' })
  reason!: string;
}

export class BulkEnteredDto {
  @IsArray({ message: '请选择待录入流水' })
  @ArrayMinSize(1, { message: '请先勾选本批待录入流水' })
  @ArrayMaxSize(200, { message: '单次批量最多 200 条' })
  @IsString({ each: true })
  @Matches(/^\d+$/, { each: true, message: '流水编号格式不正确' })
  ids!: string[];
}

export class CreateWarehouseExportDto {
  @IsString()
  @IsIn(['daily', 'history'], { message: '导出类型不正确' })
  exportType!: 'daily' | 'history';
}