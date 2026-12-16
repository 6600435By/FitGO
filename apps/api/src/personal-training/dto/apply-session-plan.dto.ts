import { ArrayMinSize, IsArray, IsString } from 'class-validator';

export class ApplySessionPlanDto {
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  targetBookingIds!: string[];
}
