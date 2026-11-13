from typing import Literal, Optional, Union

from pydantic import BaseModel

ReportKey = Literal['pnl', 'gst', 'outstanding', 'sales', 'customers']
PeriodKey = Literal['this_month', 'last_month', 'this_quarter', 'last_quarter', 'this_fy', 'last_fy', 'custom']
CellKind = Literal['text', 'money', 'number', 'percent', 'date']
Cell = Union[int, float, str, None]


class ReportPeriod(BaseModel):
    key: str
    label: str
    start: str
    end: str


class ReportStat(BaseModel):
    label: str
    value: Cell = None
    kind: CellKind


class ReportColumn(BaseModel):
    label: str
    kind: CellKind


class ReportSection(BaseModel):
    title: str
    columns: list[ReportColumn]
    rows: list[list[Cell]]
    total: Optional[list[Cell]] = None


class ReportOut(BaseModel):
    key: ReportKey
    title: str
    business: str
    generated_at: str
    period: ReportPeriod
    summary: list[ReportStat]
    sections: list[ReportSection]
    notes: list[str]
