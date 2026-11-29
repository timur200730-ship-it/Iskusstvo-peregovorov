const SCENARIOS = Object.freeze({
  work_project_deadline_v1: Object.freeze({
    id: "work_project_deadline_v1",
    domain: "professional",
    publicContext: "Команда обсуждает запуск проекта: заказчик настаивает на сроке, исполнитель отвечает за качество и реалистичность обещаний.",
    characterRole: "Руководитель команды, отвечающий за качество результата и сроки.",
    privateGoals: ["Не сорвать дату без необходимости", "Не обещать непроверенный объём работ"],
    constraints: ["Критические проверки качества нельзя пропустить", "Ресурсы команды ограничены"],
    alternatives: ["Сократить объём первого релиза", "Согласовать поэтапную поставку", "Пересмотреть срок"]
  }),
  everyday_family_trip_v1: Object.freeze({
    id: "everyday_family_trip_v1",
    domain: "everyday",
    publicContext: "Близкие планируют совместную поездку и пытаются согласовать бюджет, ожидания и распределение расходов.",
    characterRole: "Участник семейной поездки, для которого важны комфорт и финансовые границы.",
    privateGoals: ["Не выйти за личный бюджет", "Сохранить возможность провести время вместе"],
    constraints: ["Бюджет ограничен", "Участники по-разному понимают комфорт"],
    alternatives: ["Выбрать более короткую поездку", "Разделить часть расходов", "Отложить поездку"]
  })
});

export function getScenario(id) {
  return Object.hasOwn(SCENARIOS, id) ? SCENARIOS[id] : null;
}

export function listScenarioIds() {
  return Object.keys(SCENARIOS);
}
