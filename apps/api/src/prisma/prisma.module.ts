import { Global, Module } from '@nestjs/common';
import { ClientPhoneLookupService } from '../common/client-phone-lookup.service';
import { ClubMembershipService } from '../common/club-membership.service';
import { PtClientCardService } from '../common/pt-client-card.service';
import { PrismaService } from './prisma.service';

@Global()
@Module({
  providers: [
    PrismaService,
    ClubMembershipService,
    ClientPhoneLookupService,
    PtClientCardService,
  ],
  exports: [
    PrismaService,
    ClubMembershipService,
    ClientPhoneLookupService,
    PtClientCardService,
  ],
})
export class PrismaModule {}
