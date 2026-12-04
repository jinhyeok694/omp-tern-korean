--!strict
-- omp-tern-korean, Tern half.
--
-- Tern draws its own interface in Korean (Settings › Language, or the system language), so this
-- half only sets the interface font: Tern's UI face variable (--sans) gets Pretendard first. A plugin
-- cannot load font files (@font-face is ignored), so Pretendard must be installed; without it, Tern's
-- own face draws. The palette row and its toasts follow Tern's language (locales/).

local i18n = tern.i18n

local FONT_KEY = "pretendard_font"
local FONT_CSS = [[
* {
	--sans: "Pretendard", "Pretendard Variable", "Pretendard GOV", "Pretendard JP", "Geist", -apple-system, "SF Pro Text", system-ui, sans-serif !important;
}
]]

local function fontEnabled(): boolean
	return tern.kv.get(FONT_KEY) ~= false
end

local function applyFont()
	tern.css("font", if fontEnabled() then FONT_CSS else "")
end

local function registerCommands()
	tern.command({
		id = "toggle_font",
		title = i18n.t("font.toggle"),
		run = function(cx)
			tern.kv.set(FONT_KEY, not fontEnabled())
			applyFont()
			cx:toast("info", i18n.t(if fontEnabled() then "font.on" else "font.off"))
		end,
	})
end

applyFont()
registerCommands()

-- A palette row keeps the title it was registered with: register it again in the new language.
tern.on("locale", function()
	registerCommands()
end)
