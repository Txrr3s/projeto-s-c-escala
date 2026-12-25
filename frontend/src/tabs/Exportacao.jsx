import React from 'react';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { clsx } from 'clsx';
import { addDays, baixarExportacao, fmtDateISO, hojeIso, mondayOf } from '../lib/util';
import { Button, Card, Field, Icon, PageHeader, Seletor, inputClass } from '../components/ui';

export function Exportacao() {
  const [de, setDe] = React.useState('');
  const [ate, setAte] = React.useState(hojeIso());
  const [formato, setFormato] = React.useState('pdf');





  function atalho(periodo) {
    const hoje = new Date();
    if (periodo === 'semana-atual') {
      const seg = mondayOf(hoje);
      setDe(fmtDateISO(seg));
      setAte(fmtDateISO(addDays(seg, 6)));
    } else if (periodo === 'mes-atual') {
      setDe(fmtDateISO(new Date(hoje.getFullYear(), hoje.getMonth(), 1)));
      setAte(hojeIso());
    } else if (periodo === 'ano-atual') {
      setDe(fmtDateISO(new Date(hoje.getFullYear(), 0, 1)));
      setAte(hojeIso());
    } else {
      setDe('');
      setAte('');
    }
  }

  async function exportar() {
    const params = new URLSearchParams({ formato });
    if (de) params.set('de', de);
    if (ate) params.set('ate', ate);
    try {
      await baixarExportacao(`/api/exportar?${params}`, `relatorio-sc.${formato}`);
      toast.success('Exportação gerada!');
    } catch (err) {
      toast.error('Erro ao exportar: ' + err.message);
    }
  }


  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} className="flex flex-col gap-4">
      <PageHeader titulo="Exportação de relatórios" subtitulo="Relatórios em TXT/PDF e atalhos de período. Configurações e manutenção ficam no Painel Admin." />

      <Card>
        <h3 className="mb-3 font-semibold">Gerar relatório (TXT ou PDF)</h3>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="De">
            <input type="date" className={inputClass} value={de} onChange={(e) => setDe(e.target.value)} />
          </Field>
          <Field label="Até">
            <input type="date" className={inputClass} value={ate} onChange={(e) => setAte(e.target.value)} />
          </Field>
          <Field label="Formato">
            <Seletor
              value={formato}
              onChange={setFormato}
              options={[{ value: 'pdf', label: 'PDF' }, { value: 'txt', label: 'TXT' }]}
            />
          </Field>
          <Button variant="primary" onClick={exportar}><Icon nome="download-simple" /> Exportar</Button>
        </div>
        <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">
          O relatório inclui: histórico de alterações (auditoria com datas), profissionais cadastrados,
          contagem de turnos, escala do período e valores organizados por pagamento.
        </p>
      </Card>

      <Card>
        <h3 className="mb-3 font-semibold">Atalhos de período</h3>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => atalho('semana-atual')}>Semana atual</Button>
          <Button onClick={() => atalho('mes-atual')}>Mês atual</Button>
          <Button onClick={() => atalho('ano-atual')}>Ano atual</Button>
          <Button onClick={() => atalho('tudo')}>Tudo</Button>
        </div>
      </Card>



    </motion.div>
  );
}
