<?php
declare(strict_types=1);

/*
 * Small Excel (.xlsx) writer: sheets with a bold frozen header, filters and column widths. Rows are streamed to
 * temporary files, so large sheets do not need memory. Cells are written as text or numbers, never as formulas.
 */

function xlsx_col(int $i): string
{
    $s = '';
    for ($i++; $i > 0; $i = intdiv($i - 1, 26)) {
        $s = chr(65 + ($i - 1) % 26) . $s;
    }
    return $s;
}

function xlsx_text(string $s): string
{
    $s = mb_substr(mb_scrub($s, 'UTF-8'), 0, 32000);
    return htmlspecialchars((string) preg_replace('/[^\x{9}\x{A}\x{D}\x{20}-\x{D7FF}\x{E000}-\x{FFFD}\x{10000}-\x{10FFFF}]/u', '', $s), ENT_XML1 | ENT_COMPAT, 'UTF-8');
}

/**
 * Write a workbook. $sheets: name => ['head' => [labels], 'rows' => iterable of lists, 'widths' => [chars]?].
 */
function xlsx_write(string $path, array $sheets): void
{
    $zip = new ZipArchive();
    if ($zip->open($path, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
        throw new RuntimeException('The Excel file could not be created.');
    }
    $tmp = [];
    $ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    $rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    $x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    $names = [];
    $i = 0;
    foreach ($sheets as $name => $s) {
        $i++;
        $n = mb_substr(trim((string) preg_replace('~[\\\\/?*\[\]:]+~', ' ', (string) $name)), 0, 31);
        $names[] = $n;
        $f = tempnam(sys_get_temp_dir(), 'xls');
        $tmp[] = $f;
        $h = fopen($f, 'wb');
        fwrite($h, $x . '<worksheet xmlns="' . $ns . '"><sheetViews><sheetView workbookViewId="0"' . ($i === 1 ? ' tabSelected="1"' : '') . '><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>');
        $cols = max(1, count($s['head']));
        for ($c = 0; $c < $cols; $c++) {
            fwrite($h, '<col min="' . ($c + 1) . '" max="' . ($c + 1) . '" width="' . ($s['widths'][$c] ?? 16) . '" customWidth="1"/>');
        }
        fwrite($h, '</cols><sheetData>');
        $r = 1;
        $line = function (array $cells, int $style) use ($h, &$r) {
            $o = '<row r="' . $r . '">';
            foreach (array_values($cells) as $c => $v) {
                if ($v === null || $v === '') {
                    continue;
                }
                $ref = xlsx_col($c) . $r;
                if (is_bool($v)) {
                    $v = $v ? 'Yes' : 'No';
                }
                $o .= is_int($v) || is_float($v) ? '<c r="' . $ref . '"><v>' . $v . '</v></c>' : '<c r="' . $ref . '" t="inlineStr"' . ($style ? ' s="' . $style . '"' : '') . '><is><t xml:space="preserve">' . xlsx_text((string) $v) . '</t></is></c>';
            }
            fwrite($h, $o . '</row>');
            $r++;
        };
        $line($s['head'], 1);
        foreach ($s['rows'] as $row) {
            if ($r > 1048576) {
                break;
            }
            $line($row, 0);
        }
        fwrite($h, '</sheetData>' . ($r > 2 ? '<autoFilter ref="A1:' . xlsx_col($cols - 1) . ($r - 1) . '"/>' : '') . '</worksheet>');
        fclose($h);
        $zip->addFile($f, 'xl/worksheets/sheet' . $i . '.xml');
    }
    $wb = '';
    $rels = '';
    $ct = '';
    foreach ($names as $k => $n) {
        $id = $k + 1;
        $wb .= '<sheet name="' . xlsx_text($n) . '" sheetId="' . $id . '" r:id="rId' . $id . '"/>';
        $rels .= '<Relationship Id="rId' . $id . '" Type="' . $rel . '/worksheet" Target="worksheets/sheet' . $id . '.xml"/>';
        $ct .= '<Override PartName="/xl/worksheets/sheet' . $id . '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
    }
    $zip->addFromString('[Content_Types].xml', $x . '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' . $ct . '</Types>');
    $zip->addFromString('_rels/.rels', $x . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' . $rel . '/officeDocument" Target="xl/workbook.xml"/></Relationships>');
    $zip->addFromString('xl/workbook.xml', $x . '<workbook xmlns="' . $ns . '" xmlns:r="' . $rel . '"><sheets>' . $wb . '</sheets></workbook>');
    $zip->addFromString('xl/_rels/workbook.xml.rels', $x . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' . $rels . '<Relationship Id="rId' . (count($names) + 1) . '" Type="' . $rel . '/styles" Target="styles.xml"/></Relationships>');
    $zip->addFromString('xl/styles.xml', $x . '<styleSheet xmlns="' . $ns . '"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE9EBF8"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/></cellXfs></styleSheet>');
    $ok = $zip->close();
    foreach ($tmp as $f) {
        @unlink($f);
    }
    if (!$ok) {
        throw new RuntimeException('The Excel file could not be written.');
    }
}
