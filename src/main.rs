use gpui::{prelude::*, *};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use std::{borrow::Cow, ffi::{c_char,c_void,CString}};

// GPUI owns the app, NSWindow and titlebar. Swift mounts the WebKit reading
// workspace as a sibling NSView, so the two event responders stay separate.
#[link(name="MarginNative")]
unsafe extern "C" {
    fn margin_mount(view: *mut c_void);
    fn margin_action(action: *const c_char);
    fn margin_receive(url: *const c_char);
}
fn send(action: &str) {
    let key = CString::new(action).unwrap();
    unsafe { margin_action(key.as_ptr()) }
}

struct Glyphs;
impl AssetSource for Glyphs {
    fn load(&self, path:&str) -> Result<Option<Cow<'static,[u8]>>> {
        let svg:&[u8] = match path {
            "left" => include_bytes!("../native/glyphs/PanelLeft.svg"),
            "right" => include_bytes!("../native/glyphs/PanelRight.svg"),
            "search" => include_bytes!("../native/glyphs/Search.svg"),
            "add" => include_bytes!("../native/glyphs/Plus.svg"),
            "focus" => include_bytes!("../native/glyphs/Maximize2.svg"),
            "settings" => include_bytes!("../native/glyphs/Settings2.svg"),
            "home" => include_bytes!("../native/glyphs/BookOpen.svg"),
            _ => return Ok(None)
        };
        Ok(Some(Cow::Borrowed(svg)))
    }
    fn list(&self, _: &str) -> Result<Vec<SharedString>> { Ok(vec![]) }
}
struct Workspace;
fn glyph(name:&'static str) -> Svg {
    svg().path(name).size(px(16.)).text_color(rgb(0x535357))
}
fn tool(name:&'static str, label:&'static str) -> impl IntoElement {
    div().id(name).h(px(28.)).min_w(px(28.)).px(px(6.)).flex().items_center()
        .justify_center().gap(px(6.)).rounded(px(6.)).cursor_pointer()
        .hover(|d| d.bg(rgb(0xeaeaec))).active(|d| d.bg(rgb(0xdddde0)))
        .child(glyph(name)).when(!label.is_empty(),|d| d.child(label))
        .on_mouse_down(MouseButton::Left, move |_,_,_| send(name))
}
fn drag_area() -> impl IntoElement {
    div().flex_1().h_full().on_mouse_down(MouseButton::Left, |ev, win, _| {
        if ev.click_count == 2 {win.zoom_window()} else {win.start_window_move()}
    })
}
impl Render for Workspace {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div().size_full().bg(rgb(0xf7f7f8)).text_color(rgb(0x515155))
            .text_size(px(13.)).child(
            div().w_full().h(px(41.)).flex().items_center()
                .border_b_1().border_color(rgb(0xe4e4e6)).bg(rgb(0xfafafa))
                .child(div().flex().items_center().pl(px(82.)).w(px(260.)).gap(px(5.))
                    .child(tool("home","页边")).child(tool("left","论文库")))
                .child(drag_area())
                .child(div().id("search").w(px(306.)).h(px(27.)).flex()
                    .items_center().px(px(7.)).gap(px(7.)).bg(rgb(0xeeeeef))
                    .border_1().border_color(rgb(0xdedee0)).rounded(px(6.))
                    .hover(|d|d.bg(rgb(0xe7e7e9))).cursor_pointer()
                    .child(glyph("search")).child(div().flex_1().child("搜索论文或粘贴 arXiv 链接"))
                    .child(div().bg(rgb(0xfafafa)).rounded(px(4.)).px(px(5.)).text_size(px(11.)).child("⌘K"))
                    .on_mouse_down(MouseButton::Left, |_,_,_|send("search")))
                .child(drag_area())
                .child(div().flex().justify_end().items_center().pr(px(11.)).gap(px(4.)).w(px(260.))
                    .child(tool("add","导入")).child(tool("focus","专注"))
                    .child(tool("settings","")).child(tool("right","侧栏")))
            )
    }
}
fn main() {
    let app = Application::new().with_assets(Glyphs);
    app.on_open_urls(|urls| {
        for url in urls {
            if let Ok(c) = CString::new(url) {unsafe {margin_receive(c.as_ptr())}}
        }
    });
    app.run(|cx| {
        let screen = cx.primary_display().unwrap().bounds().size;
        let dims = size((screen.width - px(60.)).min(px(1530.)).max(px(910.)),
                        (screen.height - px(110.)).min(px(980.)).max(px(580.)));
        let bounds = Bounds::centered(None,dims,cx);
        cx.on_window_closed(|cx| { if cx.windows().is_empty() {cx.quit()} }).detach();
        cx.open_window(WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(bounds)),
            window_min_size: Some(size(px(900.),px(560.))),
            titlebar: Some(TitlebarOptions{
                title:Some("页边 · Margin".into()), appears_transparent:true,
                traffic_light_position:Some(point(px(14.),px(13.))),
            }), ..Default::default()
        },|win,cx|{
            let RawWindowHandle::AppKit(handle)=win.window_handle().unwrap().as_raw() else { unreachable!() };
            unsafe { margin_mount(handle.ns_view.as_ptr()) }
            cx.new(|_|Workspace)
        }).expect("无法打开阅读窗口");
        cx.activate(true);
    })
}
