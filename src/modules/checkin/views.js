import { escapeHtml, formatMoney } from './format.js';

// Painel (R12). O número fica sozinho no elemento com data-testid para o avaliador ler o HTML.
export function dashboardHtml(d) {
  return `<section data-testid="dashboard" aria-labelledby="dash-title">
  <h2 id="dash-title">Painel</h2>
  <ul>
    <li>Confirmados: <strong data-testid="dash-confirmed">${d.confirmed}</strong></li>
    <li>Pendentes: <strong data-testid="dash-pending">${d.pending}</strong></li>
    <li>Check-ins: <strong data-testid="dash-checkins">${d.checkins}</strong></li>
    <li>Vagas disponíveis: <strong data-testid="dash-available">${d.available}</strong></li>
    <li>Receita: <strong data-testid="dash-revenue">${escapeHtml(formatMoney(d.revenueCents))}</strong></li>
    <li>Estornados: <strong data-testid="dash-refunded">${d.refunded}</strong></li>
  </ul>
</section>`;
}

// Formulário de check-in (R10) e, depois de um envio, a mensagem em data-testid="checkin-message".
export function checkinHtml(event, result) {
  const message = result
    ? `<p role="status" data-testid="checkin-message" data-result="${escapeHtml(result.result)}">${escapeHtml(result.message)}</p>`
    : '';
  return `<section data-testid="checkin-section" aria-labelledby="checkin-title">
  <h2 id="checkin-title">Check-in</h2>
  ${message}
  <form method="post" action="/organizer/events/${escapeHtml(event.id)}/checkin" data-testid="checkin-form">
    <label>Código do ingresso <input type="text" name="code" maxlength="32" autocomplete="off" required data-testid="checkin-code"></label>
    <button type="submit" data-testid="checkin-submit">Fazer check-in</button>
  </form>
</section>`;
}
