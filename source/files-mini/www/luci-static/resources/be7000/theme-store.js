'use strict';
'require baseclass';
'require form';
'require fs';
'require ui';

/* Магазин тем оформления BE7000 — блок на странице «Система → Система», вкладка «Язык и стиль».
   Темы в прошивку не входят: список лежит в /usr/share/be7000/themes.json, установка и удаление —
   через /usr/bin/be7000-catalog (apk add/ del, .apk с GitHub Releases с проверкой sha256). */

var CATALOG = '/usr/bin/be7000-catalog';
var THEMES = '/usr/share/be7000/themes.json';
var LOG = '/tmp/be7000-catalog.log';

function call(cmd, args) {
	return fs.exec(CATALOG, [ cmd ].concat(args || [])).then(function(res) {
		if (res && res.code != 0)
			throw new Error((res.stderr || res.stdout || _('код %d').format(res.code)).trim());
		return res;
	});
}

function stars(n) {
	if (!n)
		return null;

	if (n >= 1000)
		return (n / 1000).toFixed(1).replace('.0', '') + 'k';

	return String(n);
}

function mb(kb) {
	return (kb / 1024).toFixed(kb < 10240 ? 1 : 0);
}

/* LuCI инстанциирует модуль без аргументов, поэтому класс виджета лежит в поле Store:
   s.taboption('language', require('be7000.theme-store').Store, '_themes', …) */
return baseclass.extend({
	Store: form.AbstractValue.extend({
	__name__: 'CBI.ThemeStore',

	render: function() {
		var self = this;

		this.node = E('div', { 'class': 'cbi-section' },
			E('p', { 'class': 'cbi-value-description' },
				_('Темы не входят в прошивку и не занимают место, пока вы их не поставите. ' +
				  'Установка идёт во внутреннюю память роутера (нужен интернет), удаление возвращает место. ' +
				  'После установки тема появится в списке «Дизайн» выше — там же её можно выбрать.')));

		this.list = E('div', {}, E('em', {}, _('Загрузка списка тем…')));
		this.node.appendChild(this.list);

		Promise.all([ this.readThemes(), this.readStatus() ]).then(function(r) {
			self.themes = r[0];
			self.status = r[1];
			self.renderList();
		}).catch(function(err) {
			self.list.appendChild(E('p', { 'class': 'alert-message warning' },
				_('Не удалось прочитать каталог тем: %s').format(err.message || err)));
		});

		return Promise.resolve(this.node);
	},

	readThemes: function() {
		return fs.read(THEMES).then(function(data) {
			return JSON.parse(data.replace(/^\uFEFF/, ''));
		});
	},

	readStatus: function() {
		return call('themes-status').then(function(res) {
			return JSON.parse((res.stdout || '{}').trim());
		});
	},

	renderList: function() {
		var self = this;

		this.list.innerHTML = '';

		if (!this.status || !this.themes) {
			this.list.appendChild(E('p', { 'class': 'alert-message warning' },
				_('Служба установки недоступна. Проверьте, что установлен /usr/bin/be7000-catalog.')));
			return;
		}

		if (this.status.flash_free != null)
			this.list.appendChild(E('p', { 'class': 'cbi-value-description' },
				_('Свободно во флеше: %s МБ').format(this.status.flash_free)));

		for (var i = 0; i < this.themes.items.length; i++)
			this.list.appendChild(this.renderTheme(this.themes.items[i]));
	},

	renderTheme: function(t) {
		var self = this;
		var st = (this.status.items && this.status.items[t.id]) || {};
		var badge = stars(t.stars);

		var title = E('div', { 'style': 'display:flex;align-items:center;gap:8px;flex-wrap:wrap' }, [
			E('strong', {}, t.title),
			t.version ? E('span', { 'class': 'label' }, t.version) : '',
			badge ? E('a', {
				'href': 'https://github.com/' + t.repo,
				'target': '_blank',
				'rel': 'noreferrer noopener',
				'class': 'label label-info',
				'style': 'text-decoration:none',
				'title': _('Популярность: %s звёзд на GitHub (%s)').format(t.stars, t.repo)
			}, '★ ' + badge) : '',
			st.builtin ? E('span', { 'class': 'label label-success' }, _('встроена')) :
				(st.installed ? E('span', { 'class': 'label label-success' }, st.active ? _('включена') : _('установлена')) :
					E('span', { 'class': 'label' }, _('не установлена'))),
			st.partial ? E('span', { 'class': 'label label-warning' }, _('установлена частично')) : '',
			t.size ? E('span', { 'style': 'margin-left:auto;opacity:.65' },
				_('~%s МБ').format(mb(t.size))) : ''
		]);

		var actions = E('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap;margin-top:6px' });

		if (!st.builtin) {
			if (!st.installed || st.partial) {
				actions.appendChild(E('button', {
					'class': 'cbi-button cbi-button-apply',
					'click': ui.createHandlerFn(this, 'handleInstall', t)
				}, st.partial ? _('Доустановить') : _('Установить')));
			}
			else {
				if (!st.active)
					actions.appendChild(E('button', {
						'class': 'cbi-button cbi-button-action',
						'click': ui.createHandlerFn(this, 'handleApply', t)
					}, _('Включить')));

				actions.appendChild(E('button', {
					'class': 'cbi-button cbi-button-remove',
					'disabled': st.active ? true : null,
					'title': st.active ? _('Сначала выберите другую тему в списке «Дизайн»') : null,
					'click': ui.createHandlerFn(this, 'handleRemove', t)
				}, _('Удалить')));
			}
		}

		return E('div', {
			'style': 'border:1px solid rgba(127,127,127,.35);border-radius:6px;padding:8px 10px;margin:8px 0'
		}, [
			title,
			E('div', { 'class': 'cbi-value-description', 'style': 'margin:4px 0 0' }, t.desc),
			actions
		]);
	},

	handleInstall: function(t, ev) {
		var self = this;
		var btn = ev.currentTarget;

		btn.disabled = true;
		btn.textContent = _('Установка…');
		btn.parentNode.parentNode.appendChild(E('p', { 'class': 'cbi-value-description' },
			_('Скачивание и установка… это может занять до минуты.')));

		call('theme-install', [ t.id ]).then(function() {
			self.waitDone();
		}).catch(function(err) {
			btn.disabled = false;
			btn.textContent = _('Установить');
			self.reportError(err);
		});
	},

	handleRemove: function(t, ev) {
		var self = this;
		var btn = ev.currentTarget;

		if (!confirm(_('Удалить тему «%s»? Она пропадёт из списка «Дизайн», место во флеше освободится.').format(t.title)))
			return;

		btn.disabled = true;
		btn.textContent = _('Удаление…');

		call('theme-remove', [ t.id ]).then(function() {
			ui.addNotification(null, E('p', {}, _('Тема «%s» удалена.').format(t.title)), 'info');
			location.reload();
		}).catch(function(err) {
			btn.disabled = false;
			btn.textContent = _('Удалить');
			self.reportError(err);
		});
	},

	handleApply: function(t) {
		call('theme-apply', [ t.id ]).then(function() {
			location.reload();
		}).catch(function(err) {
			this.reportError(err);
		});
	},

	// установка идёт в фоне: ждём, пока be7000-catalog освободится, и перечитываем страницу
	waitDone: function() {
		var self = this;
		var timer = setInterval(function() {
			self.readStatus().then(function(st) {
				if (st && st.busy)
					return;

				clearInterval(timer);
				location.reload();
			}).catch(function() { /* роутер занят — попробуем ещё раз */ });
		}, 2000);

		setTimeout(function() { clearInterval(timer); }, 300000);
	},

	reportError: function(err) {
		ui.addNotification(null, E('p', {}, _('Ошибка: %s').format(err.message || err)), 'danger');

		fs.read(LOG).then(function(text) {
			if (!text)
				return;

			ui.addNotification(null, E('pre', {
				'style': 'max-height:12em;overflow:auto;white-space:pre-wrap'
			}, text.trim()), 'warning');
		}).catch(function() {});
	}
	})
});
