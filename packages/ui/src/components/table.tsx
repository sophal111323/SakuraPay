'use client';

import * as React from 'react';
import { cn } from '../lib/cn';
import { useSakuraLang } from '../lib/i18n';
import { EmptyState, Skeleton } from './feedback-states';

export function TableContainer({
  className,
  children,
}: {
  readonly className?: string;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <div
      className={cn(
        'w-full overflow-x-auto rounded-2xl border border-sakura-primary/12 bg-white/80 backdrop-blur-md',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Table({
  className,
  children,
  ...props
}: React.TableHTMLAttributes<HTMLTableElement>): React.ReactElement {
  return (
    <table
      className={cn('w-full border-collapse text-left text-sm', className)}
      {...props}
    >
      {children}
    </table>
  );
}

export function TableHeader({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement>): React.ReactElement {
  return (
    <thead
      className={cn(
        'border-b border-sakura-primary/10 bg-sakura-soft/70 text-xs font-semibold uppercase tracking-wider text-sakura-muted',
        className,
      )}
      {...props}
    >
      {children}
    </thead>
  );
}

export function TableBody({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement>): React.ReactElement {
  return (
    <tbody
      className={cn('divide-y divide-sakura-primary/8', className)}
      {...props}
    >
      {children}
    </tbody>
  );
}

export function TableRow({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLTableRowElement>): React.ReactElement {
  return (
    <tr
      className={cn(
        'transition-colors hover:bg-sakura-soft/45 motion-reduce:transition-none',
        className,
      )}
      {...props}
    >
      {children}
    </tr>
  );
}

export function TableHead({
  className,
  children,
  ...props
}: React.ThHTMLAttributes<HTMLTableCellElement>): React.ReactElement {
  return (
    <th
      scope="col"
      className={cn('px-4 py-3 font-semibold text-sakura-muted', className)}
      {...props}
    >
      {children}
    </th>
  );
}

export function TableCell({
  className,
  children,
  ...props
}: React.TdHTMLAttributes<HTMLTableCellElement>): React.ReactElement {
  return (
    <td
      className={cn('px-4 py-3.5 align-middle text-sakura-text', className)}
      {...props}
    >
      {children}
    </td>
  );
}

export interface DataTableColumn<T> {
  readonly key: string;
  readonly header: string;
  readonly align?: 'left' | 'right' | 'center';
  readonly render: (row: T) => React.ReactNode;
}

export interface DataTableProps<T> {
  readonly columns: readonly DataTableColumn<T>[];
  readonly data: readonly T[];
  readonly getRowKey: (row: T) => string;
  readonly isLoading?: boolean;
  readonly skeletonRows?: number;
  readonly emptyTitle?: string;
  readonly emptyDescription?: string;
  readonly emptyAction?: React.ReactNode;
  readonly onRowClick?: (row: T) => void;
}

export function DataTable<T>({
  columns,
  data,
  getRowKey,
  isLoading = false,
  skeletonRows = 5,
  emptyTitle,
  emptyDescription,
  emptyAction,
  onRowClick,
}: DataTableProps<T>): React.ReactElement {
  const { km } = useSakuraLang();
  const resolvedEmptyTitle =
    emptyTitle ?? (km ? 'មិនមានទិន្នន័យទេ' : 'No records found');
  const resolvedEmptyDescription =
    emptyDescription ??
    (km
      ? 'ប្រតិបត្តិការ ឬកំណត់ត្រាដែលត្រូវគ្នានឹងបង្ហាញនៅទីនេះនៅពេលត្រូវបានបង្កើត។'
      : 'Matching transactions or records will appear here once created.');

  if (!isLoading && data.length === 0) {
    return (
      <EmptyState
        title={resolvedEmptyTitle}
        description={resolvedEmptyDescription}
        action={emptyAction}
      />
    );
  }

  return (
    <TableContainer>
      <Table>
        <TableHeader>
          <tr>
            {columns.map((col) => (
              <TableHead
                key={col.key}
                className={cn(
                  col.align === 'right' && 'text-right',
                  col.align === 'center' && 'text-center',
                )}
              >
                {col.header}
              </TableHead>
            ))}
          </tr>
        </TableHeader>
        <TableBody>
          {isLoading
            ? Array.from({ length: skeletonRows }).map((_, idx) => (
                <TableRow key={`skeleton-${idx}`}>
                  {columns.map((col) => (
                    <TableCell key={col.key}>
                      <Skeleton className="h-4 w-full max-w-[140px]" />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            : data.map((row) => (
                <TableRow
                  key={getRowKey(row)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={cn(onRowClick && 'cursor-pointer')}
                >
                  {columns.map((col) => (
                    <TableCell
                      key={col.key}
                      className={cn(
                        col.align === 'right' && 'text-right',
                        col.align === 'center' && 'text-center',
                      )}
                    >
                      {col.render(row)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
