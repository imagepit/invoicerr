import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiOperation, ApiProduces, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';

import { ActiveCompany } from '@/decorators/active-company.decorator';
import { ActiveRole } from '@/decorators/active-role.decorator';
import { User } from '@/decorators/user.decorator';
import { CurrentUser } from '@/types/user';
import { RequiresScope } from '@/utils/scope-check';
import { CompanyRole } from '../../../../prisma/generated/prisma/client';
import { isValidIsoDay, utcDayMs } from '../date-params';
import { ExpenseReportService } from './expense-report.service';

function reportDate(value: unknown, name: string): string {
  if (
    typeof value !== 'string' ||
    !isValidIsoDay(value) ||
    new Date(value).toISOString().slice(0, 10) !== value
  ) {
    throw new BadRequestException(`${name} must be a valid calendar date (YYYY-MM-DD).`);
  }
  return value;
}

@ApiTags('documents')
@Controller('documents/expense-report')
export class ExpenseReportController {
  constructor(private readonly expenseReports: ExpenseReportService) {}

  @Get('pdf')
  @RequiresScope('expenses:read')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Download a claimant’s expense report as PDF' })
  @ApiProduces('application/pdf')
  @ApiQuery({ name: 'claimant', required: true, type: String })
  @ApiQuery({ name: 'dateFrom', required: true, type: String })
  @ApiQuery({ name: 'dateTo', required: true, type: String })
  @ApiQuery({ name: 'category', required: false, type: String })
  @ApiQuery({ name: 'generatedOn', required: false, type: String, description: 'Issue date (YYYY-MM-DD)' })
  @ApiResponse({ status: 200, schema: { type: 'string', format: 'binary' } })
  async downloadPdf(
    @ActiveCompany() companyId: string,
    @ActiveRole() role: CompanyRole | undefined,
    @User() user: CurrentUser,
    @Query() query: Record<string, unknown>,
  ): Promise<StreamableFile> {
    const { claimant, category } = query;
    if (typeof claimant !== 'string' || !claimant.trim()) {
      throw new BadRequestException('claimant is required and must be a single user ID.');
    }
    if (role !== 'OWNER' && role !== 'ADMIN' && (role !== 'MEMBER' || claimant !== user.id)) {
      throw new ForbiddenException('You can only export your own expenses.');
    }
    const dateFrom = reportDate(query.dateFrom, 'dateFrom');
    const dateTo = reportDate(query.dateTo, 'dateTo');
    if (dateFrom > dateTo) throw new BadRequestException('dateFrom must be on or before dateTo.');
    if (category !== undefined && (typeof category !== 'string' || !category.trim())) {
      throw new BadRequestException('category must be a single category key.');
    }
    const generatedOn =
      query.generatedOn === undefined ? undefined : reportDate(query.generatedOn, 'generatedOn');
    if (generatedOn && Math.abs(Date.parse(generatedOn) - utcDayMs(new Date())) > 86_400_000) {
      throw new BadRequestException('generatedOn must be within one day of the current UTC date.');
    }

    const pdf = await this.expenseReports.generatePdf(companyId, {
      claimant,
      dateFrom,
      dateTo,
      ...(category && { category }),
      ...(generatedOn && { generatedOn }),
    });
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `attachment; filename="expense-report-${dateFrom}-${dateTo}.pdf"`,
    });
  }
}
