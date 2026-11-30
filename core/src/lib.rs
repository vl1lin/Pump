//! Ядро расчёта центробежного насоса (формула Эйлера, Стодола—Майзель)
//! и геометрии планов скоростей. Реализация строго по методике:
//! все линейные размеры — в метрах, углы — в радианах, n — в об/с.

pub const G: f64 = 9.81;

/// Исходные данные (ввод пользователя, «удобные» единицы)
#[derive(Debug, Clone, Copy)]
pub struct Inputs {
    pub d1_mm: f64,   // входной диаметр решетки лопастей, мм
    pub d2_mm: f64,   // выходной диаметр решетки лопастей, мм
    pub b1_mm: f64,   // ширина канала на входе, мм
    pub b2_mm: f64,   // ширина канала на выходе, мм
    pub z: f64,       // число лопастей
    pub s1_mm: f64,   // ширина лопасти у входного диаметра, мм
    pub s2_mm: f64,   // ширина лопасти у выходного диаметра, мм
    pub beta_l1_deg: f64, // входной угол наклона лопасти, град
    pub beta_l2_deg: f64, // выходной угол наклона лопасти, град
    pub i_deg: f64,   // угол атаки, град
    pub alpha1_deg: f64, // угол натекания в абс. движении, град
    pub n_rpm: f64,   // частота вращения, об/мин
    pub rho: f64,     // плотность жидкости, кг/м^3
}

/// Результаты расчёта (СИ)
#[derive(Debug, Clone, Copy, Default)]
pub struct Results {
    // план скоростей на входе
    pub u1: f64,       // окружная скорость на входе, м/с
    pub beta1_deg: f64,// угол потока в относительном движении, град
    pub c1m: f64,      // меридиональная составляющая c1, м/с
    pub c1: f64,       // абсолютная скорость на входе, м/с
    pub w1: f64,       // относительная скорость на входе, м/с
    // подача колеса
    pub delta1: f64,   // ширина участка входа, закрытого лопастью, м
    pub f1: f64,       // площадь проходного сечения на входе, м^2
    pub qk: f64,       // подача колеса, м^3/с
    pub qk_h: f64,     // подача колеса, м^3/ч
    // план скоростей на выходе
    pub u2: f64,       // окружная скорость на выходе, м/с
    pub delta2: f64,   // ширина участка выхода, закрытого лопастью, м
    pub f2: f64,       // площадь проходного сечения на выходе, м^2
    pub c2m: f64,      // меридиональная составляющая c2, м/с
    pub dw: f64,       // смещение относительной скорости (Стодола—Майзель), м/с
    pub c2u: f64,      // окружная составляющая c2, м/с
    pub beta2_deg: f64,// угол выхода потока (относительный), град
    pub alpha2_deg: f64,// угол выхода потока (абсолютный), град
    pub w2: f64,       // относительная скорость на выходе, м/с
    pub c2: f64,       // абсолютная скорость на выходе, м/с
    pub w2p: f64,      // w2' — относительная скорость без учёта вихря, м/с
    // теоретические показатели (Эйлер)
    pub lpt: f64,      // удельная полезная работа лопастей, Дж/кг
    pub ht: f64,       // теоретический напор, м
    pub nt: f64,       // теоретическая мощность, Вт
    pub mlt: f64,      // момент взаимодействия потока с лопастями, Н·м
}

/// Предупреждения (битовая маска)
pub const WARN_BETA1_NONPOS: i32 = 1;   // β1 = βл1 − i ≤ 0 — нет осевого входа
pub const WARN_F1_NONPOS: i32 = 2;      // F1 ≤ 0 — лопасти перекрывают вход
pub const WARN_F2_NONPOS: i32 = 4;      // F2 ≤ 0 — лопасти перекрывают выход
pub const WARN_C2U_NONPOS: i32 = 8;     // c2u ≤ 0 — напор не создаётся
pub const WARN_W2_DIR: i32 = 16;        // u2 − c2u ≤ 0 — опрокидывание w2
pub const WARN_BAD_INPUT: i32 = 32;     // нечисловые/неположительные исходные

pub fn compute(inp: &Inputs) -> (Results, i32) {
    let mut warn = 0i32;
    let mut r = Results::default();

    // перевод в СИ
    let d1 = inp.d1_mm / 1000.0;
    let d2 = inp.d2_mm / 1000.0;
    let b1 = inp.b1_mm / 1000.0;
    let b2 = inp.b2_mm / 1000.0;
    let s1 = inp.s1_mm / 1000.0;
    let s2 = inp.s2_mm / 1000.0;
    let bl1 = inp.beta_l1_deg.to_radians();
    let bl2 = inp.beta_l2_deg.to_radians();
    let ai = inp.i_deg.to_radians();
    let a1 = inp.alpha1_deg.to_radians();
    let n = inp.n_rpm / 60.0; // об/с
    let z = inp.z;
    let rho = inp.rho;

    let base_ok = [d1, d2, b1, b2, s1, s2, n, rho, z].iter().all(|v| v.is_finite())
        && bl1.is_finite() && bl2.is_finite() && ai.is_finite() && a1.is_finite()
        && d1 > 0.0 && d2 > 0.0 && n > 0.0 && z > 0.0;
    if !base_ok {
        return (r, WARN_BAD_INPUT);
    }

    // --- 2. План скоростей на входе ---
    r.u1 = core::f64::consts::PI * d1 * n;
    let beta1 = bl1 - ai;
    r.beta1_deg = beta1.to_degrees();
    if beta1 <= 0.0 || beta1.tan() <= 0.0 {
        warn |= WARN_BETA1_NONPOS;
    }
    r.c1m = r.u1 * beta1.tan();
    r.c1 = r.c1m / a1.sin();
    r.w1 = r.u1 / beta1.cos();

    // --- 3. Подача колеса при оптимальном режиме ---
    r.delta1 = s1 / bl1.sin();
    r.f1 = (core::f64::consts::PI * d1 - z * r.delta1) * b1;
    if r.f1 <= 0.0 {
        warn |= WARN_F1_NONPOS;
        return (r, warn); // дальнейший расчёт бессмысленен
    }
    r.qk = r.c1m * r.f1;
    r.qk_h = r.qk * 3600.0;

    // --- 4. План скоростей на выходе ---
    r.u2 = core::f64::consts::PI * d2 * n;
    r.delta2 = s2 / bl2.sin();
    r.f2 = (core::f64::consts::PI * d2 - z * r.delta2) * b2;
    if r.f2 <= 0.0 {
        warn |= WARN_F2_NONPOS;
        return (r, warn);
    }
    r.c2m = r.qk / r.f2;
    r.dw = core::f64::consts::PI / z * r.u2
        * (bl2.sin() - (d1 / d2).powi(2) * bl1.sin());
    r.c2u = r.u2 - r.dw - r.c2m / bl2.tan();
    if r.c2u <= 0.0 {
        warn |= WARN_C2U_NONPOS;
    }
    if r.u2 - r.c2u <= 0.0 {
        warn |= WARN_W2_DIR;
    }
    r.beta2_deg = r.c2m.atan2(r.u2 - r.c2u).to_degrees();
    r.alpha2_deg = r.c2m.atan2(r.c2u).to_degrees();
    r.w2 = r.c2m.hypot(r.u2 - r.c2u);
    r.c2 = r.c2m.hypot(r.c2u);
    r.w2p = r.c2m / bl2.sin();

    // --- 5. Теоретические показатели (уравнение Эйлера) ---
    r.lpt = r.c2u * r.u2;
    r.ht = r.lpt / G;
    r.nt = rho * r.qk * r.lpt;
    r.mlt = rho * r.qk * r.c2u * d2 / 2.0;

    (r, warn)
}

// ---------- WebAssembly API (сырые экспорты, без wasm-bindgen) ----------

use std::cell::RefCell;

thread_local! {
    static RES: RefCell<Results> = const { RefCell::new(Results {
        u1: 0.0, beta1_deg: 0.0, c1m: 0.0, c1: 0.0, w1: 0.0,
        delta1: 0.0, f1: 0.0, qk: 0.0, qk_h: 0.0,
        u2: 0.0, delta2: 0.0, f2: 0.0, c2m: 0.0, dw: 0.0, c2u: 0.0,
        beta2_deg: 0.0, alpha2_deg: 0.0, w2: 0.0, c2: 0.0, w2p: 0.0,
        lpt: 0.0, ht: 0.0, nt: 0.0, mlt: 0.0,
    }) };
}

/// Принять исходные данные, выполнить расчёт, вернуть маску предупреждений.
#[no_mangle]
pub extern "C" fn pump_set_inputs(
    d1_mm: f64, d2_mm: f64, b1_mm: f64, b2_mm: f64, z: f64,
    s1_mm: f64, s2_mm: f64, beta_l1_deg: f64, beta_l2_deg: f64,
    i_deg: f64, alpha1_deg: f64, n_rpm: f64, rho: f64,
) -> i32 {
    let inp = Inputs {
        d1_mm, d2_mm, b1_mm, b2_mm, z, s1_mm, s2_mm,
        beta_l1_deg, beta_l2_deg, i_deg, alpha1_deg, n_rpm, rho,
    };
    let (r, warn) = compute(&inp);
    RES.with(|c| *c.borrow_mut() = r);
    warn
}

macro_rules! getter {
    ($name:ident, $field:ident) => {
        #[no_mangle]
        pub extern "C" fn $name() -> f64 {
            RES.with(|c| c.borrow().$field)
        }
    };
}

getter!(pump_u1, u1);
getter!(pump_beta1_deg, beta1_deg);
getter!(pump_c1m, c1m);
getter!(pump_c1, c1);
getter!(pump_w1, w1);
getter!(pump_delta1, delta1);
getter!(pump_f1, f1);
getter!(pump_qk, qk);
getter!(pump_qk_h, qk_h);
getter!(pump_u2, u2);
getter!(pump_delta2, delta2);
getter!(pump_f2, f2);
getter!(pump_c2m, c2m);
getter!(pump_dw, dw);
getter!(pump_c2u, c2u);
getter!(pump_beta2_deg, beta2_deg);
getter!(pump_alpha2_deg, alpha2_deg);
getter!(pump_w2, w2);
getter!(pump_c2, c2);
getter!(pump_w2p, w2p);
getter!(pump_lpt, lpt);
getter!(pump_ht, ht);
getter!(pump_nt, nt);
getter!(pump_mlt, mlt);

// ---------- Тесты ----------

#[cfg(test)]
mod tests {
    use super::*;

    fn control_inputs() -> Inputs {
        Inputs {
            d1_mm: 88.0, d2_mm: 190.0, b1_mm: 21.0, b2_mm: 10.0, z: 6.0,
            s1_mm: 6.5, s2_mm: 3.0, beta_l1_deg: 22.0, beta_l2_deg: 32.0,
            i_deg: 2.5, alpha1_deg: 90.0, n_rpm: 3000.0, rho: 1000.0,
        }
    }

    fn assert_close(actual: f64, expected: f64, name: &str) {
        let tol = (expected.abs() * 2e-3).max(2e-4); // значения методики округлены
        assert!(
            (actual - expected).abs() <= tol,
            "{name}: получено {actual}, ожидалось {expected} (±{tol})"
        );
    }

    #[test]
    fn control_example() {
        let (r, warn) = compute(&control_inputs());
        assert_eq!(warn, 0, "не должно быть предупреждений");
        assert_close(r.u1, 13.823, "u1");
        assert_close(r.beta1_deg, 19.5, "beta1");
        assert_close(r.c1m, 4.895, "c1m");
        assert_close(r.c1, 4.895, "c1");
        assert_close(r.w1, 14.664, "w1");
        assert_close(r.delta1, 0.01735, "delta1");
        assert_close(r.f1, 3.619e-3, "F1");
        assert_close(r.qk, 0.01772, "Qk");
        assert_close(r.qk_h, 63.78, "Qk_h");
        assert_close(r.u2, 29.845, "u2");
        assert_close(r.delta2, 5.661e-3, "delta2");
        assert_close(r.f2, 5.629e-3, "F2");
        assert_close(r.c2m, 3.147, "c2m");
        assert_close(r.dw, 7.025, "dw");
        assert_close(r.c2u, 17.783, "c2u");
        assert_close(r.beta2_deg, 14.62, "beta2");
        assert_close(r.alpha2_deg, 10.04, "alpha2");
        assert_close(r.w2, 12.466, "w2");
        assert_close(r.c2, 18.060, "c2");
        assert_close(r.w2p, 5.939, "w2p");
        assert_close(r.lpt, 530.7, "lpt");
        assert_close(r.ht, 54.10, "Ht");
        assert_close(r.nt, 9403.0, "Nt");
        assert_close(r.mlt, 29.93, "Mlt");
    }

    #[test]
    fn invalid_inputs_flagged() {
        let mut inp = control_inputs();
        inp.i_deg = 25.0; // β1 = 22 − 25 < 0
        let (_, warn) = compute(&inp);
        assert_ne!(warn & WARN_BETA1_NONPOS, 0);

        let mut inp = control_inputs();
        inp.s1_mm = 40.0; // лопасти перекрывают вход: F1 < 0
        let (_, warn) = compute(&inp);
        assert_ne!(warn & WARN_F1_NONPOS, 0);

        let mut inp = control_inputs();
        inp.n_rpm = -1.0;
        let (_, warn) = compute(&inp);
        assert_ne!(warn & WARN_BAD_INPUT, 0);
    }
}
