'use strict';
'require view';
'require fs';
'require ui';

/* Обновление прошивки BE7000 в один клик: проверка новой версии, скачивание,
   проверка образа и прошивка с сохранением настроек и списка пакетов. */

var BIN = '/usr/bin/be7000-update';

/* разделы отчёта: скрипт пишет их латиницей, пользователю показываем по-русски */
var STAGE = { SISTEMA: 'система', PAKETY: 'пакеты', ZAGRUZKA: 'загрузка', ZHURNALY: 'журналы',
	DMESG: 'dmesg', SLUZHBY: 'службы', WIFI: 'Wi-Fi', SET: 'сеть', SVYAZ: 'связь',
	FAERVOL: 'фаервол', PROKSI: 'прокси', OPT: '/opt', HRANILISHCHE: 'накопители',
	KONFIGI: 'конфиги', PROVERKI: 'проверки', ARHIV: 'архив',
	TEMP_SH: 'отправка на temp.sh', X0_AT: 'отправка на x0.at' };

function run(cmd) {
	return fs.exec(BIN, [cmd]).then(function(r) {
		try { return JSON.parse(r.stdout); } catch (e) { return { error: r.stderr || r.stdout || _('нет ответа') }; }
	}).catch(function(e) { return { error: e.message || String(e) }; });
}

return view.extend({
	handleSaveApply: null,
	handleSave: null,
	handleReset: null,

	load: function() { return run('check'); },

	show: function(s) {
		var box = document.getElementById('upd-box');
		if (s.error) {
			box.replaceChildren(E('p', { 'class': 'alert-message warning' }, s.error),
				E('button', { 'class': 'btn cbi-button', 'click': ui.createHandlerFn(this, 'recheck') }, _('Проверить снова')));
			return;
		}
		var els = [ E('p', {}, [ _('Установлена: '), E('strong', {}, s.current + (s.variant == 'mini' ? ' (mini)' : '')) ]) ];
		if (!s.available) {
			els.push(E('p', {}, _('Обновлений нет — это последняя версия.')));
			els.push(E('button', { 'class': 'btn cbi-button', 'click': ui.createHandlerFn(this, 'recheck') }, _('Проверить снова')));
		} else {
			els.push(E('p', {}, [ _('Доступна новая версия: '), E('strong', {}, s.latest), '. ',
				E('a', { 'href': s.notes, 'target': '_blank', 'rel': 'noreferrer' }, _('Что нового')) ]));
			if (s.blocked) {
				els.push(E('p', { 'class': 'alert-message warning' }, _('С версии %s на %s обновиться кнопкой нельзя (нужна версия не ниже %s) — установите вручную по инструкции к релизу.').format(s.current, s.latest, s.min)));
				box.replaceChildren.apply(box, els);
				return;
			}
			if (s.state == 'error')
				els.push(E('p', { 'class': 'alert-message warning' }, s.msg));
			els.push(E('button', { 'class': 'btn cbi-button cbi-button-apply', 'click': ui.createHandlerFn(this, 'confirm', s) }, _('Обновить')));
		}
		box.replaceChildren.apply(box, els);
	},

	recheck: function() {
		return run('check').then(L.bind(this.show, this));
	},

	confirm: function(s) {
		ui.showModal(_('Обновление до %s').format(s.latest), [
			E('p', {}, _('Роутер скачает прошивку, проверит её и установит. Настройки и установленные пакеты сохранятся.')),
			E('p', {}, _('Интернет пропадёт примерно на 4–5 минут. Не выключайте питание роутера, пока он не загрузится.')),
			E('div', { 'class': 'right' }, [
				E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Отмена')), ' ',
				E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(this, 'start') }, _('Обновить'))
			])
		]);
	},

	start: function() {
		var self = this;
		ui.showModal(_('Обновление'), [ E('p', { 'class': 'spinning', 'id': 'upd-step' }, _('Скачивание и проверка прошивки…')) ]);
		return fs.exec(BIN, ['download']).then(function() {
			return self.wait();
		});
	},

	wait: function() {
		var self = this;
		return new Promise(function(r) { window.setTimeout(r, 2000); }).then(function() {
			return run('status');
		}).then(function(s) {
			if (s.state == 'downloading')
				return self.wait();
			if (s.state != 'ready') {
				ui.hideModal();
				self.show(s.error ? s : Object.assign(s, { state: 'error', msg: s.msg || _('Не удалось подготовить прошивку') }));
				return;
			}
			document.getElementById('upd-step').textContent = _('Прошивка установлена в память, роутер перезагружается. Не выключайте питание…');
			return fs.exec(BIN, ['install']).catch(function() {}).then(function() {
				ui.awaitReconnect();
			});
		});
	},

	report: function() {
		var st = document.getElementById('rep-st');
		var self = this;
		st.textContent = _('Сбор… до 2 минут.');
		// сбор в фоне: синхронный вызов не укладывается в таймаут rpc 20 с
		return self.startReport(['collect-start', '-'], '/tmp/be7000-report.collect.json').then(function(status) {
			if (!status.size || status.file !== '/tmp/be7000-report.tar.gz')
				throw new Error(_('Архив не создан. Проверьте /tmp/be7000-report.log'));
			// Штатный механизм LuCI для скачивания больших файлов без таймаута XHR.
			var form = E('form', { method: 'post', action: L.env.cgi_base + '/cgi-download' }, [
				E('input', { type: 'hidden', name: 'sessionid', value: L.env.sessionid }),
				E('input', { type: 'hidden', name: 'path', value: status.file }),
				E('input', { type: 'hidden', name: 'filename', value: 'be7000-report-' + new Date().toISOString().slice(0, 10) + '.tar.gz' })
			]);
			document.body.appendChild(form);
			form.submit();
			form.remove();
			st.textContent = _('Архив готов. Проверьте загрузки браузера.');
		}).catch(function(e) { st.textContent = _('Ошибка: ') + (e.message || e); });
	},

	startReport: function(args, file) {
		// Если RPC потерял ответ, читаем статус именно этого запуска. Повторно не отправляем.
		var poll = { job: String(Date.now()) + String(Math.floor(Math.random() * 100000)),
			deadline: Date.now() + 720000, changed: Date.now(), missing: 0 };
		fs.exec('/usr/bin/be7000-report', args.concat(poll.job)).then(function(r) {
			var status;
			try { status = JSON.parse(r.stdout); } catch (e) {}
			if (status && status.error) poll.error = status.error;
			else if (r.code) poll.error = _('Не удалось запустить отчёт. Проверьте /tmp/be7000-report.log');
		}).catch(function() { /* Проверяем статус через отдельный запрос. */ });
		return this.waitUpload(file, poll);
	},

	waitUpload: function(file, poll) {
		var self = this;
		return new Promise(function(resolve) { window.setTimeout(resolve, 3000); }).then(function() {
			return fs.read(file).catch(function() { return ''; });
		}).then(function(data) {
			var now = Date.now();
			var status;
			try { status = JSON.parse(data); } catch (e) {}
			if (poll.error) throw new Error(poll.error);
			if (status && status.job !== poll.job) status = null;
			if (status && status.error) throw new Error(status.error);
			if (status && (status.url || status.file)) return status;

			if (status && status.state === 'running') {
				poll.missing = 0;
				if (poll.last !== data) {
					poll.last = data;
					poll.changed = now;
				}
				var stage = status.stage ? (STAGE[status.stage] || status.stage) + ', ' : '';
				var elapsed = (status.elapsed || 0) + Math.floor((now - poll.changed) / 1000);
				var label = status.stage === 'TEMP_SH' || status.stage === 'X0_AT' ? _('Отправка… ') : _('Сбор… ');
				document.getElementById('rep-st').textContent = label + stage + elapsed + _(' с');
			} else if (++poll.missing >= 10) {
				throw new Error(_('статус отчёта недоступен (журнал /tmp/be7000-report.log)'));
			}

			if (now - poll.changed >= 360000 || now >= poll.deadline)
				throw new Error(_('отчёт слишком долго не завершается (журнал /tmp/be7000-report.log)'));

			return self.waitUpload(file, poll);
		});
	},

	upload: function() {
		var st = document.getElementById('rep-st');
		var box = document.getElementById('rep-link');
		var self = this;
		st.textContent = _('Сбор и отправка… это может занять пару минут.');
		box.replaceChildren();
		var note = (document.getElementById('rep-note') || {}).value || '';
		return self.startReport(['upload-start', note.trim() || ' '], '/tmp/be7000-report.upload.json').then(function(s) {
			var inp = E('input', { 'type': 'text', 'value': s.url, 'readonly': 'readonly', 'class': 'cbi-input-text', 'style': 'width:100%' });
			function copied() { st.textContent = _('Ссылка скопирована — отправьте её автору.'); }
			box.replaceChildren(
				E('p', {}, s.sent ? _('Отчёт отправлен автору. Если пишете в тему прошивки — приложите и эту ссылку:') : _('Отчёт загружен. Отправьте эту ссылку автору — по ней он скачает архив с диагностикой:')),
				inp,
				E('p', {}, [ E('button', { 'class': 'btn cbi-button cbi-button-apply', 'click': function() {
					inp.select();
					if (navigator.clipboard && navigator.clipboard.writeText)
						navigator.clipboard.writeText(s.url).then(copied).catch(function() { document.execCommand('copy'); copied(); });
					else { document.execCommand('copy'); copied(); }
				} }, _('Копировать ссылку')) ]),
				E('p', { 'class': 'cbi-section-descr' }, _('Ссылка живёт около 72 часов. Внутри — журналы, состояние Wi-Fi, сети, разгрузки, дисков и список автоматических проверок. Пароли и ключи вырезаны, MAC-адреса и внешние IP скрыты.'))
			);
			st.textContent = '';
		}).catch(function(e) { st.textContent = _('Ошибка: ') + (e.message || e); });
	},

	render: function(s) {
		var v = E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, _('Обновление прошивки')),
			E('div', { 'class': 'cbi-map-descr' }, _('Проверка и установка новой версии сборки в один клик. Обновление идёт с сохранением настроек и установленных пакетов — так же, как через «Резервная копия / Обновление ПО» с отмеченными галками.')),
			E('div', { 'class': 'cbi-section', 'id': 'upd-box' }),
			E('h3', {}, _('Отчёт для автора')),
			E('div', { 'class': 'cbi-section' }, [
				E('p', {}, _('«Скачать отчёт» сохраняет архив на вашем устройстве. «Отправить автору» загружает его на публичный файлообменник и пытается передать ссылку автору. Доступ есть у каждого, кто знает ссылку. Внутри всё состояние роутера: журналы и сбои, Wi-Fi (каналы, ширины, скорости клиентов, AQL), сеть и разгрузка, диски и USB, конфиги и автоматический список проверок с пометкой, что именно сломано. Перед публикацией ссылки проверьте содержимое архива. Автоматическое скрытие личных данных может быть неполным.')),
				E('textarea', { 'id': 'rep-note', 'class': 'cbi-input-textarea', 'rows': 3, 'maxlength': 2000, 'style': 'width:100%', 'placeholder': _('Что не работает и с какого момента (необязательно)') }),
				E('button', { 'class': 'btn cbi-button', 'click': ui.createHandlerFn(this, 'report') }, _('Скачать отчёт')), ' ',
				E('button', { 'class': 'btn cbi-button cbi-button-apply', 'click': ui.createHandlerFn(this, 'upload') }, _('Отправить автору')),
				E('p', {}, E('span', { 'id': 'rep-st' })),
				E('div', { 'id': 'rep-link' })
			])
		]);
		window.setTimeout(L.bind(this.show, this, s), 0);
		return v;
	}
});
