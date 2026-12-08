import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class AssignPersonalBookingDto {
  /** Existing roster client. Omit when booking a guest by phone + FIO. */
  @IsOptional()
  @IsString()
  clientId?: string;

  /** Optional when guest is booked by FIO only (NO_PHONE journal mark). */
  @ValidateIf(
    (o: AssignPersonalBookingDto) =>
      !o.clientId?.trim() && Boolean(o.phone?.trim()),
  )
  @IsString()
  @MinLength(5)
  phone?: string;

  @ValidateIf((o: AssignPersonalBookingDto) => !o.clientId?.trim())
  @IsString()
  @MinLength(1)
  firstName?: string;

  @ValidateIf((o: AssignPersonalBookingDto) => !o.clientId?.trim())
  @IsString()
  @MinLength(1)
  lastName?: string;

  /** From phone lookup (1С / FitGO). */
  @IsOptional()
  @IsString()
  clientExternalId?: string;

  @IsISO8601()
  startAt!: string;

  /** Подарочная ПТ — не идёт в общий % мотивации */
  @IsOptional()
  @IsBoolean()
  isComplimentary?: boolean;

  /**
   * Dual trainerClub+trainerStaff only: CLUB = control/payroll, PERSONAL = Мои оплаты.
   * Ignored when trainer has a single scheme.
   */
  @IsOptional()
  @IsIn(['CLUB', 'PERSONAL'])
  ptFlow?: 'CLUB' | 'PERSONAL';

  /** Basis chosen at assign: cash / gift / block. */
  @IsOptional()
  @IsIn(['PAID', 'GIFT', 'BLOCK', 'UNKNOWN'])
  payKind?: 'PAID' | 'GIFT' | 'BLOCK' | 'UNKNOWN';

  /** Membership / pack line name for GIFT or BLOCK. */
  @IsOptional()
  @IsString()
  basisServiceName?: string;
}
