import { SalesService } from '../sales/sales.service';
import { ExpensesService } from '../expenses/expenses.service';
import { QuerySalesDto } from '../sales/dto/query-sales.dto';
import { QueryExpensesDto } from '../expenses/dto/query-expenses.dto';
import { Controller, Get, Query } from '@nestjs/common';
import { QueryLowStockDto } from './dto/query-low-stock.dto';
import { QueryReportsDto } from './dto/query-reports.dto';
import { ReportsService } from './reports.service';

@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reportsService: ReportsService,
    private readonly salesService: SalesService,
    private readonly expensesService: ExpensesService,
  ) {}

  @Get('sales')
  sales(@Query() query: QuerySalesDto) {
    return this.salesService.findAll(query);
  }

  @Get('expenses')
  expenses(@Query() query: QueryExpensesDto) {
    return this.expensesService.findAll(query);
  }

  @Get('sales-total')
  salesTotal(@Query() query: QueryReportsDto) {
    return this.reportsService.salesTotal(query);
  }

  @Get('payment-methods')
  paymentMethods(@Query() query: QueryReportsDto) {
    return this.reportsService.paymentMethods(query);
  }

  @Get('low-stock')
  lowStock(@Query() query: QueryLowStockDto) {
    return this.reportsService.lowStock(query);
  }

  @Get('pending-orders')
  pendingOrders(@Query() query: QueryReportsDto) {
    return this.reportsService.pendingOrders(query);
  }

  @Get('sales-by-category')
  salesByCategory(@Query() query: QueryReportsDto) {
    return this.reportsService.salesByCategory(query);
  }
}
