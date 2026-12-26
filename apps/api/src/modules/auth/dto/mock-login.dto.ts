import { IsString, Length } from 'class-validator';

export class MockLoginDto {
  @IsString()
  @Length(1, 32, { message: '工号长度需为 1-32 位' })
  employeeNo: string;
}